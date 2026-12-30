/**
 * Completion payload for a cloud-agent step whose run finished.
 *
 * The live NOTIFY path and the reconciliation sweep must record the same output.
 */
import { and, eq } from 'drizzle-orm';
import { db } from '../../db/drizzle';
import { agentRuns, playbookRuns, playbookStepRuns } from '../../db/schema';
import { readCloudAgentReply } from '../cloudAgentService';
import { restoreApprovedPullRequestDocuments } from '../githubConnectorOperations';
import { parseStepOutput } from './descriptorValidation';
import { extractRecordLinks, type PlaybookStepLink } from './stepLinks';

const REPLY_TIMEOUT_MS = 15_000;

export async function cloudAgentCompletionOutput(agentRunId: string): Promise<Record<string, unknown>> {
  const run = await db.query.agentRuns.findFirst({
    where: eq(agentRuns.id, agentRunId),
    columns: { cloudPrUrl: true },
  });
  const pullRequestUrl = run?.cloudPrUrl ?? null;
  if (pullRequestUrl) await restoreDocuments(agentRunId, pullRequestUrl);
  const links = await recordLinks(agentRunId);
  return parseStepOutput('cloud-agent', {
    runId: agentRunId,
    status: 'completed',
    pullRequestUrl,
    ...(links.length > 0 ? { links } : {}),
  });
}

/** Records the agent listed in its reply. The step completes without them when the reply cannot be read. */
async function recordLinks(agentRunId: string): Promise<PlaybookStepLink[]> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const reply = await Promise.race([
      readCloudAgentReply(agentRunId),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('The agent service did not answer in time.')), REPLY_TIMEOUT_MS);
      }),
    ]);
    return reply ? extractRecordLinks(reply) : [];
  } catch (error) {
    console.warn(
      `[playbook] could not read the records listed by cloud agent run ${agentRunId}:`,
      error instanceof Error ? error.message : String(error),
    );
    return [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The build agent is told to copy the approved documents exactly, but a model can reword them.
 * A GitHub error here does not stop the step: the PR exists, and the evidence step reports a mismatch.
 */
async function restoreDocuments(agentRunId: string, pullRequestUrl: string): Promise<void> {
  try {
    // A repeated event for a finished step must not add commits to a PR that people now own.
    const [step] = await db
      .select({ input: playbookStepRuns.inputInline, project: playbookRuns.project })
      .from(playbookStepRuns)
      .innerJoin(playbookRuns, eq(playbookRuns.id, playbookStepRuns.runId))
      .where(and(eq(playbookStepRuns.agentRunId, agentRunId), eq(playbookStepRuns.status, 'suspended')))
      .limit(1);
    const { source, specification, implementationPlan } = step?.input ?? {};
    if (!step || source !== 'github-issue' || typeof specification !== 'string' || typeof implementationPlan !== 'string') return;
    const { restored } = await restoreApprovedPullRequestDocuments({
      project: step.project, pullRequestUrl, specification, implementationPlan,
    });
    if (restored.length > 0) {
      console.info(`[playbook] restored approved documents in ${pullRequestUrl}: ${restored.join(', ')}`);
    }
  } catch (error) {
    console.warn(
      `[playbook] could not restore the approved documents in ${pullRequestUrl}:`,
      error instanceof Error ? error.message : String(error),
    );
  }
}
