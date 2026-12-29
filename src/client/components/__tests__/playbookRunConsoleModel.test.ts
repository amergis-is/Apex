import type { PlaybookStepRun } from '../../../shared/types/playbook';
import { groupTimelineSteps } from '../playbookRunConsoleModel';

function step(id: string, stepId: string): PlaybookStepRun {
  return {
    id,
    stepId,
    stepType: 'cursor-agent',
    status: 'completed',
    title: stepId,
    startedAt: '2026-12-10T00:00:00.000Z',
    completedAt: '2026-12-10T00:01:00.000Z',
  } as PlaybookStepRun;
}

describe('groupTimelineSteps', () => {
  it('keeps non-loop steps as single entries and groups consecutive #pass steps', () => {
    const entries = groupTimelineSteps([
      step('s1', 'setup'),
      step('s2', 'draft#1'),
      step('s3', 'review#1'),
      step('s4', 'draft#2'),
      step('s5', 'review#2'),
      step('s6', 'publish'),
    ]);

    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({ kind: 'single', index: 1 });
    expect(entries[1]).toMatchObject({
      kind: 'loop-group',
      passes: [
        { passNumber: 1, steps: [{ index: 2 }, { index: 3 }] },
        { passNumber: 2, steps: [{ index: 4 }, { index: 5 }] },
      ],
    });
    expect(entries[2]).toMatchObject({ kind: 'single', index: 6 });
  });
});
