/**
 * TBI-020 — the latency path.
 *
 * When an agent run finishes, the Playbook step waiting on it should move within seconds rather
 * than within a sweep interval. This subscribes to terminal agent-run events and resumes the
 * correlated step immediately.
 *
 * It is explicitly allowed to miss events, which is why `playbookReconciliationService` exists. A
 * NOTIFY is not durable: an instance restarting between the agent run finishing and the event
 * arriving loses it, and nothing replays it. Treating this path as best-effort is what lets it stay
 * simple — no acknowledgement, no retry, no dead-letter. The sweep is the guarantee.
 *
 * The failure case is the one worth stating. A terminal event carries an outcome, and a step whose
 * agent run *failed* must fail rather than resume as though the work happened. Reading the status
 * off the envelope rather than assuming success is the difference between a Playbook that reports
 * what occurred and one that reports that it ran.
 */
import { eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { playbookStepRuns } from '../db/schema';
import { subscribeAllRunEvents } from './pgNotifyService';
import { advanceRun } from './playbookAdvanceService';
import { cloudAgentCompletionOutput } from './playbookSteps/cloudAgentCompletion';
import { cursorAgentCompletionOutput } from './playbookSteps/cursorAgentCompletion';
import { recordInteractiveTurnFinished } from './playbookSteps/agentTaskChat';
import { isInteractiveAgentTaskRow } from './playbookSteps/registry';
import { describeAgentRunFailure } from './playbookSteps/agentRunFailure';
import { resumeStepRun } from './playbookSteps/stepRuns';
import { settleFailedAgentStep } from './playbookSteps/agentStepRecovery';
import type {
  AgentRunEventEnvelope,
  AgentRunEventStatus,
  AgentRunEventType,
} from '../../shared/types/chat';

/** The three outcomes that end an agent run. Anything else is progress, not a conclusion. */
const TERMINAL_EVENT_STATUSES: ReadonlySet<AgentRunEventStatus> = new Set([
  'completed',
  'failed',
  'cancelled',
]);

/**
 * The event types that describe the run itself. Terminal envelopes are built as one of these.
 *
 * Status alone cannot answer the question. An envelope carries a `status` for the event it
 * describes, not for the run, so a `phase` event reports `completed` when that phase ends while
 * the turn carries on. Reading status by itself ended a step on the first phase to finish, which
 * resumed it with no answer to pass on and reported the run a success.
 */
const TERMINAL_EVENT_TYPES: ReadonlySet<AgentRunEventType> = new Set([
  'done',
  'error',
  'cancel',
]);

export type TerminalEventOutcome =
  /** The correlated step moved. */
  | { handled: 'resumed'; stepRunId: string }
  /** The correlated step failed, because the agent run did. */
  | { handled: 'failed'; stepRunId: string }
  /** The agent run hit a temporary problem, and Apex started another attempt. */
  | { handled: 'retrying'; stepRunId: string }
  /** A step was found but had already moved — a duplicate delivery, which is ordinary. */
  | { handled: 'already-moved'; stepRunId: string }
  /** The scorecard workspace is not on this instance yet. The sweep retries it. */
  | { handled: 'deferred'; stepRunId: string }
  /** No Playbook step is waiting on this agent run. Most events are this: ordinary chat traffic. */
  | { handled: 'not-correlated' };

/**
 * Both halves are required, and the asymmetry is deliberate: missing a real terminal costs a
 * delay, because the reconciliation sweep finds it within the minute, while acting on a false one
 * completes the run with no output and nothing afterwards corrects it.
 */
export function isTerminalRunEvent(event: AgentRunEventEnvelope): boolean {
  // The interactive runtime ends a good run with the reply itself and sends no `done` event. A
  // message sent during a run always reports `running`.
  if (event.type === 'message') return event.phase === 'completion' && event.status === 'completed';
  return TERMINAL_EVENT_TYPES.has(event.type) && TERMINAL_EVENT_STATUSES.has(event.status);
}

/**
 * Moves the step correlated with a finished agent run.
 *
 * Idempotence is the conditional update inside `resumeStepRun`, not a check here. A second
 * delivery matches zero rows because the status is no longer `suspended`, and is reported as
 * already-moved. Reading the row first and then writing would leave a window in which two
 * deliveries both see `suspended` and both advance the run.
 */
export async function handleTerminalAgentRunEvent(
  event: AgentRunEventEnvelope
): Promise<TerminalEventOutcome> {
  if (!isTerminalRunEvent(event)) return { handled: 'not-correlated' };

  const [step] = await db
    .select({
      id: playbookStepRuns.id,
      runId: playbookStepRuns.runId,
      // The graph node, not the row: it is what the engine is parked at and how it is told to go on.
      stepId: playbookStepRuns.stepId,
      stepType: playbookStepRuns.stepType,
      status: playbookStepRuns.status,
      outputInline: playbookStepRuns.outputInline,
    })
    .from(playbookStepRuns)
    .where(eq(playbookStepRuns.agentRunId, event.runId))
    .limit(1);

  if (!step) return { handled: 'not-correlated' };

  // An Agent task is one step type. Only the draft on its row says it is a chat with an assignee.
  if (isInteractiveAgentTaskRow(step.stepType, step.outputInline)) {
    const turn = await recordInteractiveTurnFinished({
      stepRunId: step.id,
      agentRunId: event.runId,
      threadId: event.threadId,
      failedReason: event.status === 'completed'
        ? undefined
        : describeAgentRunFailure({
            agentRunId: event.runId,
            status: event.status,
            cause: event.detail,
          }).reason,
    });
    if (turn === 'handed-off') {
      await advanceRun(step.runId, step.stepId);
      return { handled: 'resumed', stepRunId: step.id };
    }
    return { handled: 'already-moved', stepRunId: step.id };
  }

  if (event.status === 'completed' && step.stepType === 'cloud-agent') {
    const output = await cloudAgentCompletionOutput(event.runId);
    const moved = await resumeStepRun({ stepRunId: step.id, output });
    if (!moved) return { handled: 'already-moved', stepRunId: step.id };
    await advanceRun(step.runId, step.stepId);
    return { handled: 'resumed', stepRunId: step.id };
  }

  if (event.status === 'completed') {
    const output = await cursorAgentCompletionOutput({
      stepType: step.stepType,
      agentRunId: event.runId,
      completedAt: event.timestamp,
      threadId: event.threadId,
    });
    if (!output) return { handled: 'deferred', stepRunId: step.id };
    const moved = await resumeStepRun({
      stepRunId: step.id,
      // DoD-2: the next step must be able to read what this one produced.
      output,
    });

    if (!moved) return { handled: 'already-moved', stepRunId: step.id };

    /*
     * Resuming the step is only half of it: without this the run sits at `running` with nothing
     * left to wake it, because the event that would have advanced it has just been consumed. Only
     * the delivery that actually moved the step advances, so a redelivery cannot start the next
     * step twice — though `advanceRun` would refuse that anyway.
     */
    await advanceRun(step.runId, step.stepId);

    return { handled: 'resumed', stepRunId: step.id };
  }

  /*
   * Failed or cancelled. Cursor work cannot resume mid-turn, so the step either starts again after
   * a temporary problem or is parked for a person to decide.
   */
  if (step.status !== 'suspended') {
    return { handled: 'already-moved', stepRunId: step.id };
  }

  const settled = await settleFailedAgentStep({
    stepRunId: step.id,
    stepType: step.stepType,
    agentRunId: event.runId,
    status: event.status,
    eventDetail: event.detail,
  });

  return { handled: settled, stepRunId: step.id };
}

let unsubscribe: (() => void) | null = null;

/**
 * Registers the subscription. Called once at startup, after the flag check.
 *
 * Errors are swallowed with a log rather than propagated: this is a best-effort path, and an
 * exception escaping into `pgNotifyService`'s dispatch loop would break event delivery for every
 * other subscriber, including the chat streams a person is watching.
 */
export function startPlaybookTerminalEventListener(): void {
  if (unsubscribe) return;

  unsubscribe = subscribeAllRunEvents((event) => {
    if (!isTerminalRunEvent(event)) return;

    void handleTerminalAgentRunEvent(event).catch((error: Error) => {
      console.error(
        `[playbook] terminal event for agent run ${event.runId} failed to resume its step:`,
        error.message
      );
    });
  });
}

export function stopPlaybookTerminalEventListener(): void {
  unsubscribe?.();
  unsubscribe = null;
}
