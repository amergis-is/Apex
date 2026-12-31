/**
 * What happens to a Playbook step when its agent run fails.
 *
 * A temporary problem on a read-only Agent task is retried here, so nobody has to press Retry for
 * something that clears by itself. Every other failure is parked for a person. A step whose agent
 * can write outside Apex, such as the build step, is never retried here: a second attempt could
 * open a second pull request.
 *
 * The terminal event and the reconciliation sweep both call this, and every App Service instance
 * receives the event. Both writes are conditional on the agent run that failed, so one caller moves
 * the step and the rest change nothing.
 */
import { and, eq, inArray, lt, sql } from 'drizzle-orm';
import { db } from '../../db/drizzle';
import { agentRuns, playbookDefinitionVersions, playbookRuns, playbookStepRuns } from '../../db/schema';
import type { PlaybookGraph } from '../../../shared/types/playbook';
import { actingUserId } from '../playbookActingUser';
import * as playbookEngine from '../playbookEngine';
import { iterationIndex } from '../playbookLoopCursor';
import { isReadOnlyCursorAgentNode } from '../playbookMcpCapabilityService';
import { restoreRetryable } from '../playbookRunActionService';
import { describeAgentRunFailure } from './agentRunFailure';
import { failStepRun } from './stepRuns';

/** Automatic attempts after the first. Each one already waits for the repository by itself. */
export const MAX_AUTOMATIC_STEP_RETRIES = 2;

const LIVE_RUN_STATUSES = ['running', 'suspended'] as const;

interface FailedAgentStep {
  stepRunId: string;
  stepType: string;
  agentRunId: string;
  /** `failed` or `cancelled`. */
  status: string;
  /** Used when the agent run row holds no error of its own. */
  eventDetail?: string | null;
}

interface RetryContext {
  runId: string;
  stepId: string;
  project: string;
  initiatorUserId: string;
  definitionVersionId: string;
  graph: PlaybookGraph;
}

async function loadRetryContext(stepRunId: string): Promise<RetryContext | null> {
  const [row] = await db
    .select({
      runId: playbookStepRuns.runId,
      stepId: playbookStepRuns.stepId,
      project: playbookRuns.project,
      initiatorUserId: actingUserId,
      definitionVersionId: playbookRuns.definitionVersionId,
      graph: playbookDefinitionVersions.graph,
    })
    .from(playbookStepRuns)
    .innerJoin(playbookRuns, eq(playbookStepRuns.runId, playbookRuns.id))
    .innerJoin(
      playbookDefinitionVersions,
      eq(playbookRuns.definitionVersionId, playbookDefinitionVersions.id),
    )
    .where(eq(playbookStepRuns.id, stepRunId))
    .limit(1);
  return row ? { ...row, graph: row.graph as PlaybookGraph } : null;
}

/** Takes the step for one more attempt. Returns false when it moved already or has none left. */
async function claimAutomaticRetry(
  runId: string,
  stepRunId: string,
  agentRunId: string,
): Promise<boolean> {
  const unavailable = new Error('automatic-retry-unavailable');
  const now = new Date().toISOString();
  try {
    await db.transaction(async (tx) => {
      const claimed = await tx
        .update(playbookStepRuns)
        .set({
          status: 'running',
          agentRunId: null,
          resumeToken: null,
          expiresAt: null,
          automaticRetryCount: sql`${playbookStepRuns.automaticRetryCount} + 1`,
          updatedAt: now,
        })
        .where(and(
          eq(playbookStepRuns.id, stepRunId),
          eq(playbookStepRuns.status, 'suspended'),
          eq(playbookStepRuns.agentRunId, agentRunId),
          lt(playbookStepRuns.automaticRetryCount, MAX_AUTOMATIC_STEP_RETRIES),
        ))
        .returning({ id: playbookStepRuns.id });
      if (claimed.length === 0) throw unavailable;

      const live = await tx
        .update(playbookRuns)
        .set({ status: 'running', updatedAt: now })
        .where(and(eq(playbookRuns.id, runId), inArray(playbookRuns.status, [...LIVE_RUN_STATUSES])))
        .returning({ id: playbookRuns.id });
      if (live.length === 0) throw unavailable;
    });
    return true;
  } catch (error) {
    if (error === unavailable) return false;
    throw error;
  }
}

async function retryStep(step: FailedAgentStep, reason: string): Promise<boolean> {
  const context = await loadRetryContext(step.stepRunId);
  const node = context?.graph.nodes.find(
    (candidate) => candidate.id === iterationIndex(context.stepId).baseId,
  );
  if (!context || !node || !isReadOnlyCursorAgentNode(node)) return false;
  if (!(await claimAutomaticRetry(context.runId, step.stepRunId, step.agentRunId))) return false;

  console.info('playbook.step.automatic_retry_started', {
    project: context.project,
    runId: context.runId,
    stepRunId: step.stepRunId,
    failedAgentRunId: step.agentRunId,
  });
  let failure: unknown;
  try {
    const outcome = await playbookEngine.retry({
      runId: context.runId,
      graph: context.graph,
      projectName: context.project,
      initiatorUserId: context.initiatorUserId,
      definitionVersionId: context.definitionVersionId,
      stepRunId: step.stepRunId,
      stepId: context.stepId,
      retriedByUserId: context.initiatorUserId,
    });
    if (outcome.endedAs === 'failed') failure = outcome.error ?? new Error('The retry failed.');
  } catch (error) {
    failure = error;
  }
  if (failure !== undefined) {
    console.warn(
      `[playbook] automatic retry of step run ${step.stepRunId} did not start:`,
      failure instanceof Error ? failure.message : String(failure),
    );
    await restoreRetryable(context.runId, step.stepRunId, reason);
  }
  return true;
}

export async function settleFailedAgentStep(step: FailedAgentStep): Promise<'retrying' | 'failed'> {
  const run = await db.query.agentRuns.findFirst({
    where: eq(agentRuns.id, step.agentRunId),
    columns: { lastError: true },
  });
  const failure = describeAgentRunFailure({
    agentRunId: step.agentRunId,
    status: step.status,
    cause: run?.lastError?.trim() || step.eventDetail,
    mayHavePushedWork: step.stepType === 'cloud-agent',
  });

  if (failure.temporary && step.stepType === 'cursor-agent' && (await retryStep(step, failure.reason))) {
    return 'retrying';
  }
  await failStepRun({
    stepRunId: step.stepRunId,
    // Another instance may have started a new attempt on this step. Only this agent run's step fails.
    agentRunId: step.agentRunId,
    retryable: true,
    reason: failure.reason,
    detail: failure.detail,
  });
  return 'failed';
}
