import type { PlaybookStepRun } from '../../../shared/types/playbook';
import { changedLines, lineDiff } from '../lineDiff';
import { outcomeDisplayLabel, playbookRunResult } from '../playbookRunResult';

function step(
  outputInline: Record<string, unknown>,
  overrides: Partial<PlaybookStepRun> = {},
): PlaybookStepRun {
  return {
    id: 'step-1',
    stepId: 'step-1',
    stepType: 'cursor-agent',
    status: 'completed',
    outputInline,
    ...overrides,
  } as unknown as PlaybookStepRun;
}

describe('playbookRunResult', () => {
  it('returns null when no step recorded an outcome, link, or status note', () => {
    expect(playbookRunResult({ steps: [step({ output: 'Plain text' })] })).toBeNull();
  });

  it('works for any Playbook that records an outcome without a pull request', () => {
    const result = playbookRunResult({
      steps: [
        step(
          { outcome: 'blocked', links: [{ label: 'Work item #42', url: 'https://dev.azure.com/org/proj/_workitems/edit/42' }] },
          { id: 'triage', inputInline: { outcomes: ['ready', 'blocked'], attentionOutcomes: ['blocked'] } },
        ),
      ],
    });
    expect(result).toEqual({
      outcome: 'blocked',
      needsAttention: true,
      outcomeStepRunId: 'triage',
      links: [{ label: 'Work item #42', url: 'https://dev.azure.com/org/proj/_workitems/edit/42' }],
      statusNotes: [],
    });
  });

  it('collects links, status notes, and the latest declared outcome across steps', () => {
    const result = playbookRunResult({
      steps: [
        step({ issueUrl: 'https://github.com/a/b/issues/360', issueNumber: 360 }, { id: 'issues' }),
        step({ pullRequestUrl: 'https://github.com/a/b/pull/362' }, { id: 'deliver' }),
        step({ statusNote: 'No CI checks ran on this pull request.', statusAttention: true }, { id: 'evidence' }),
        step(
          { outcome: 'changes-requested' },
          { id: 'review', inputInline: { outcomes: ['approved', 'changes-requested'], attentionOutcomes: ['changes-requested'] } },
        ),
      ],
    });
    expect(result).toEqual({
      outcome: 'changes-requested',
      needsAttention: true,
      outcomeStepRunId: 'review',
      links: [
        { label: 'Issue #360', url: 'https://github.com/a/b/issues/360' },
        { label: 'Pull request #362', url: 'https://github.com/a/b/pull/362' },
      ],
      statusNotes: [{ text: 'No CI checks ran on this pull request.', attention: true }],
    });
  });

  it('does not flag an outcome outside attentionOutcomes', () => {
    const result = playbookRunResult({
      steps: [
        step(
          { outcome: 'approved', statusNote: 'CI checks: 4 of 4 passed.', statusAttention: false },
          { id: 'review', inputInline: { outcomes: ['approved', 'changes-requested'], attentionOutcomes: ['changes-requested'] } },
        ),
      ],
    });
    expect(result).toMatchObject({ outcome: 'approved', needsAttention: false });
    expect(outcomeDisplayLabel('changes-requested')).toBe('Changes requested');
  });
});

describe('lineDiff', () => {
  it('finds changed lines and folds the rest', () => {
    const before = ['a', 'b', 'c', 'd', 'e', 'old'].join('\n');
    const after = ['a', 'b', 'c', 'd', 'e', 'new', 'more'].join('\n');
    expect(changedLines(lineDiff(before, after)!)).toEqual([
      { kind: 'gap', count: 3 },
      { kind: 'same', text: 'd' },
      { kind: 'same', text: 'e' },
      { kind: 'removed', text: 'old' },
      { kind: 'added', text: 'new' },
      { kind: 'added', text: 'more' },
    ]);
  });
});
