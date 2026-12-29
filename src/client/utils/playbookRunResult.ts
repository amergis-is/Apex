/** What a run produced, read from its steps: the review verdict, the pull request and its checks. */
import type { PlaybookRunDetail } from '../../shared/types/playbook';

export interface PlaybookRunResult {
  verdict: string | null;
  /** True when the verdict asks for changes, so a plain "Completed" would mislead. */
  changesRequested: boolean;
  reviewStepRunId: string | null;
  pullRequestUrl: string | null;
  issueUrl: string | null;
  issueLabel: string;
  checkSummary: string | null;
  /** True when the checks did not all pass, or did not run. */
  checksNeedAttention: boolean;
  testsNotRun: string | null;
}

const VERDICT_LINE = /^[\s>#*_-]*verdict[\s*_]*:[\s*_]*(.+)$/im;
const NOT_RUN_LINE = /^[\s>#*_-]*tests? not run[\s*_]*:[\s*_]*(.+)$/im;
const ASKS_FOR_CHANGES = /request|change|block|reject|not ready|do not merge/i;
const NO_CHANGES = /\bno (?:changes?|blockers?|blocking)\b/i;
const NOTHING = /^(?:none|n\/a|nothing)\b/i;

/** An http link from a step output, or null. Any other scheme must not become a link. */
export function httpLink(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim()) ? value.trim() : null;
}

function plainLine(match: RegExpExecArray | null): string | null {
  const text = match?.[1].replace(/[*_`]+/g, '').trim();
  return text || null;
}

/** "owner/repo#12" as "PR #12", for a link a person can read. */
export function pullRequestLabel(url: string): string {
  const number = /\/pull(?:request)?\/(\d+)/i.exec(url)?.[1];
  return number ? `Pull request #${number}` : 'Pull request';
}

export function issueLabel(issueNumber: unknown): string {
  return typeof issueNumber === 'number' || (typeof issueNumber === 'string' && issueNumber)
    ? `Issue #${issueNumber}`
    : 'Issue';
}

export function playbookRunResult(run: Pick<PlaybookRunDetail, 'steps'>): PlaybookRunResult | null {
  const result: PlaybookRunResult = {
    verdict: null,
    changesRequested: false,
    reviewStepRunId: null,
    pullRequestUrl: null,
    issueUrl: null,
    issueLabel: 'Issue',
    checkSummary: null,
    checksNeedAttention: false,
    testsNotRun: null,
  };
  for (const step of run.steps) {
    const output = step.outputInline;
    if (!output || step.status !== 'completed') continue;
    result.pullRequestUrl = httpLink(output.pullRequestUrl) ?? result.pullRequestUrl;
    const issueUrl = httpLink(output.issueUrl);
    if (issueUrl) {
      result.issueUrl = issueUrl;
      result.issueLabel = issueLabel(output.issueNumber);
    }
    if (typeof output.checkSummary === 'string' && output.checkSummary) {
      result.checkSummary = output.checkSummary;
      result.checksNeedAttention = !/^CI checks: (\d+) of \1 passed\.$/.test(output.checkSummary);
    }
    // Only a review that ran after the pull request opened can judge it.
    if (!result.pullRequestUrl) continue;
    const text = [output.output, output.reportMd].filter((part) => typeof part === 'string').join('\n');
    const verdict = plainLine(VERDICT_LINE.exec(text));
    if (!verdict) continue;
    const testsNotRun = plainLine(NOT_RUN_LINE.exec(text));
    result.verdict = verdict;
    result.changesRequested = ASKS_FOR_CHANGES.test(verdict) && !NO_CHANGES.test(verdict);
    result.reviewStepRunId = step.id;
    result.testsNotRun = testsNotRun && !NOTHING.test(testsNotRun) ? testsNotRun : null;
  }
  return result.pullRequestUrl ? result : null;
}
