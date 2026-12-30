import { describeAgentRunFailure } from '../services/playbookSteps/agentRunFailure';

const RUN_ID = '5f0c1c5e-1f0e-4f43-9f43-0d3f6f2f7a10';

function describeFailure(cause: string | null, status = 'failed', mayHavePushedWork = false) {
  return describeAgentRunFailure({ agentRunId: RUN_ID, status, cause, mayHavePushedWork });
}

describe('describeAgentRunFailure', () => {
  it.each([
    'Repository is syncing the pinned commit. Retry this question in a minute.',
    'Repository content is unavailable',
    'ConnectError: [unknown] Premature close',
    'read ECONNRESET',
    'Worker lost (heartbeat expired)',
    'Never claimed (worker lost before lease)',
  ])('treats "%s" as temporary and does not show it', (cause) => {
    const failure = describeFailure(cause);

    expect(failure.temporary).toBe(true);
    expect(failure.reason).not.toContain(cause);
    expect(failure.reason).not.toContain(RUN_ID);
    expect(failure.detail).toBe(`Agent run ${RUN_ID} ended as failed: ${cause}`);
  });

  it('shows the cause of any other failure without the run id', () => {
    expect(describeFailure('Model quota reached.')).toEqual({
      reason: 'The agent could not finish this step: Model quota reached.',
      detail: `Agent run ${RUN_ID} ended as failed: Model quota reached.`,
      temporary: false,
    });
  });

  it.each([
    ['failed', 'Run exceeded configured hard limit', 'The agent ran out of time before it finished.'],
    ['cancelled', 'Worker lost (heartbeat expired)', 'The agent was stopped before it finished.'],
    ['failed', null, 'The agent could not finish this step.'],
  ])('does not call %s with %s temporary', (status, cause, reason) => {
    expect(describeFailure(cause, status)).toMatchObject({ reason, temporary: false });
  });

  it('asks a person to look for pushed work before they retry a build', () => {
    expect(describeFailure('socket hang up', 'failed', true).reason).toContain('pull request');
    expect(describeFailure('socket hang up').reason).not.toContain('pull request');
  });
});
