/** Turns the technical end of an agent run into what the run page tells a person. */

export interface AgentRunFailure {
  /** Shown on the page: what happened, and what a person can do. */
  reason: string;
  /** The technical text with the agent run id, for Details. */
  detail: string;
  /** True when the same step can be expected to work on another attempt. */
  temporary: boolean;
}

const REPOSITORY_NOT_READY = /syncing the pinned commit|repository content is unavailable/i;
const CONNECTION_DROPPED =
  /premature close|socket hang up|\b(?:ECONNRESET|ETIMEDOUT|EPIPE|EAI_AGAIN|ECONNREFUSED)\b/i;
const WORKER_LOST = /^(?:worker lost|never claimed|background worker heartbeat expired)/i;
const OUT_OF_TIME = /exceeded configured hard limit/i;

const CHECK_FOR_PUSHED_WORK =
  ' First check the repository for a new branch or pull request, because the agent may have pushed work.';

function explain(status: string, cause: string): { reason: string; temporary: boolean } {
  if (status === 'cancelled') {
    return { reason: 'The agent was stopped before it finished.', temporary: false };
  }
  if (REPOSITORY_NOT_READY.test(cause)) {
    return {
      reason: 'Apex could not load the repository code. Retry the step. If it fails again, ask an administrator to check the repository connection.',
      temporary: true,
    };
  }
  if (CONNECTION_DROPPED.test(cause)) {
    return { reason: 'The connection to the agent dropped. Retry the step.', temporary: true };
  }
  if (WORKER_LOST.test(cause)) {
    return { reason: 'The agent stopped before it finished. Retry the step.', temporary: true };
  }
  if (OUT_OF_TIME.test(cause)) {
    return { reason: 'The agent ran out of time before it finished.', temporary: false };
  }
  return {
    reason: cause
      ? `The agent could not finish this step: ${cause}`
      : 'The agent could not finish this step.',
    temporary: false,
  };
}

export function describeAgentRunFailure(input: {
  agentRunId: string;
  status: string;
  cause?: string | null;
  /** True for a step whose agent can push code, so a second attempt can repeat its work. */
  mayHavePushedWork?: boolean;
}): AgentRunFailure {
  const cause = input.cause?.trim() ?? '';
  const { reason, temporary } = explain(input.status, cause);
  return {
    reason: input.mayHavePushedWork && temporary ? `${reason}${CHECK_FOR_PUSHED_WORK}` : reason,
    detail: `Agent run ${input.agentRunId} ended as ${input.status}${cause ? `: ${cause}` : '.'}`,
    temporary,
  };
}
