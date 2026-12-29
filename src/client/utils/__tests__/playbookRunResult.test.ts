import type { PlaybookStepRun } from '../../../shared/types/playbook';
import { changedLines, lineDiff } from '../lineDiff';
import { playbookRunResult } from '../playbookRunResult';

function step(stepType: string, outputInline: Record<string, unknown>, id = stepType): PlaybookStepRun {
  return { id, stepId: id, stepType, status: 'completed', outputInline } as unknown as PlaybookStepRun;
}

const delivery = step('cloud-agent', { pullRequestUrl: 'https://github.com/a/b/pull/362' });

describe('playbookRunResult', () => {
  it('has no result before a pull request exists', () => {
    expect(playbookRunResult({ steps: [step('connector', { issueUrl: 'https://github.com/a/b/issues/1' })] })).toBeNull();
  });

  it('reads the verdict, the checks and the tests that did not run', () => {
    const result = playbookRunResult({
      steps: [
        step('connector', { issueUrl: 'https://github.com/a/b/issues/360', issueNumber: 360 }, 'issues'),
        step('cursor-agent', { output: 'Verdict: Approve' }, 'qa'),
        delivery,
        step('connector', { checkSummary: 'No CI checks ran on this pull request.' }, 'evidence'),
        step('cursor-agent', { output: '**Verdict:** Request changes\nTests not run: integration tests\n\n…' }, 'review'),
      ],
    });
    expect(result).toMatchObject({
      verdict: 'Request changes',
      changesRequested: true,
      reviewStepRunId: 'review',
      issueLabel: 'Issue #360',
      checksNeedAttention: true,
      testsNotRun: 'integration tests',
    });
  });

  it('does not raise an approval with no gaps', () => {
    const result = playbookRunResult({
      steps: [
        delivery,
        step('connector', { checkSummary: 'CI checks: 4 of 4 passed.' }),
        step('cursor-agent', { output: 'Verdict: Approve, no changes needed\nTests not run: none' }),
      ],
    });
    expect(result).toMatchObject({ changesRequested: false, checksNeedAttention: false, testsNotRun: null });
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
