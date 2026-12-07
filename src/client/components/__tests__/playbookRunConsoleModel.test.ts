import type { PlaybookRunDetail, PlaybookStepRun } from '../../../shared/types/playbook';
import { attentionStep, focusedStep } from '../playbookRunConsoleModel';

function step(id: string, status: PlaybookStepRun['status']): PlaybookStepRun {
  return {
    id,
    runId: 'run-1',
    stepId: `${id}-node`,
    stepType: 'cursor-agent',
    status,
    agentRunId: null,
    resumeToken: null,
    outputInline: null,
    outputBlobRef: null,
    expiresAt: null,
    startedAt: '2026-12-07T10:00:00.000Z',
    completedAt: null,
    createdAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:00:00.000Z',
  } as PlaybookStepRun;
}

function run(steps: PlaybookStepRun[], currentStepId: string | null = null): PlaybookRunDetail {
  return {
    runId: 'run-1',
    project: 'Apex',
    definitionId: 'def-1',
    definitionName: 'Release notes',
    definitionVersionId: 'ver-1',
    versionNumber: 2,
    status: 'running',
    initiatorUserId: 'user-1',
    startedAt: '2026-12-07T10:00:00.000Z',
    completedAt: null,
    steps,
    currentStepId,
    suspension: null,
  };
}

describe('attentionStep', () => {
  it('prefers the newest step that is running or parked', () => {
    const result = attentionStep(
      run([step('a', 'completed'), step('b', 'suspended'), step('c', 'running')]),
    );
    expect(result?.id).toBe('c');
  });

  it('falls back to the retryable step the run stopped on', () => {
    const data = run(
      [step('a', 'completed'), step('b', 'failed_retryable')],
      'b-node',
    );
    expect(attentionStep(data)?.id).toBe('b');
  });

  it('returns null when nothing needs the user', () => {
    expect(attentionStep(run([step('a', 'completed'), step('b', 'failed')]))).toBeNull();
  });
});

describe('focusedStep', () => {
  it('shows the step the user picked over the attention step', () => {
    const data = run([step('a', 'suspended'), step('b', 'completed')]);
    expect(focusedStep(data, 'b')?.id).toBe('b');
  });

  it('shows the attention step when nothing was picked', () => {
    const data = run([step('a', 'completed'), step('b', 'suspended')]);
    expect(focusedStep(data, null)?.id).toBe('b');
  });

  it('shows the last step when nothing needs attention', () => {
    const data = run([step('a', 'completed'), step('b', 'completed')]);
    expect(focusedStep(data, null)?.id).toBe('b');
  });

  it('returns null for a run with no steps', () => {
    expect(focusedStep(run([]), null)).toBeNull();
  });
});
