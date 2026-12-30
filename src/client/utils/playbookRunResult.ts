/**
 * What a run produced, read from its completed steps: the latest declared outcome, any links
 * steps returned, and any status notes. Works for any Playbook without knowing its workflow.
 */
import type { PlaybookRunDetail } from '../../shared/types/playbook';

export interface PlaybookRunLink {
  label: string;
  url: string;
}

export interface PlaybookRunResult {
  outcome: string | null;
  /** True when the outcome is listed in the step's `attentionOutcomes`. */
  needsAttention: boolean;
  outcomeStepRunId: string | null;
  links: PlaybookRunLink[];
  statusNotes: Array<{ text: string; attention: boolean }>;
}

/** An http link from a step output, or null. Any other scheme must not become a link. */
export function httpLink(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim()) ? value.trim() : null;
}

/** "owner/repo#12" as "Pull request #12", for a link a person can read. */
export function pullRequestLabel(url: string): string {
  const number = /\/pull(?:request)?\/(\d+)/i.exec(url)?.[1];
  return number ? `Pull request #${number}` : 'Pull request';
}

export function issueLabel(issueNumber: unknown): string {
  return typeof issueNumber === 'number' || (typeof issueNumber === 'string' && issueNumber)
    ? `Issue #${issueNumber}`
    : 'Issue';
}

/** Turns a stored outcome slug (`changes-requested`) into readable words (`Changes requested`). */
export function outcomeDisplayLabel(outcome: string): string {
  const words = outcome.replace(/[-_]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : outcome;
}

/** All valid http links recorded on one step output, deduplicated by URL. */
export function stepOutputLinks(output: Record<string, unknown> | null | undefined): PlaybookRunLink[] {
  if (!output) return [];
  const seen = new Set<string>();
  const links: PlaybookRunLink[] = [];
  const add = (label: string, rawUrl: unknown) => {
    const url = httpLink(rawUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    links.push({ label, url });
  };

  if (Array.isArray(output.links)) {
    for (const item of output.links) {
      if (!item || typeof item !== 'object') continue;
      const { label, url } = item as { label?: unknown; url?: unknown };
      if (typeof label === 'string' && label.trim()) add(label.trim(), url);
    }
  }
  const prUrl = httpLink(output.pullRequestUrl);
  if (prUrl) add(pullRequestLabel(prUrl), prUrl);
  if (output.issueUrl) add(issueLabel(output.issueNumber), output.issueUrl);
  return links;
}

function isAttentionOutcome(outcome: string, inputInline: Record<string, unknown> | null | undefined): boolean {
  const list = inputInline?.attentionOutcomes;
  return Array.isArray(list) && list.some((item) => typeof item === 'string' && item.toLowerCase() === outcome.toLowerCase());
}

export function playbookRunResult(run: Pick<PlaybookRunDetail, 'steps'>): PlaybookRunResult | null {
  let outcome: string | null = null;
  let needsAttention = false;
  let outcomeStepRunId: string | null = null;
  const seenUrls = new Set<string>();
  const links: PlaybookRunLink[] = [];
  const statusNotes: Array<{ text: string; attention: boolean }> = [];

  for (const step of run.steps) {
    const output = step.outputInline;
    if (!output || step.status !== 'completed') continue;

    for (const link of stepOutputLinks(output)) {
      if (seenUrls.has(link.url)) continue;
      seenUrls.add(link.url);
      links.push(link);
    }

    if (typeof output.statusNote === 'string' && output.statusNote.trim()) {
      statusNotes.push({ text: output.statusNote.trim(), attention: output.statusAttention === true });
    } else if (typeof output.checkSummary === 'string' && output.checkSummary.trim()) {
      // Backwards compatibility for runs recorded before `statusNote`.
      const text = output.checkSummary.trim();
      statusNotes.push({ text, attention: !/^CI checks: (\d+) of \1 passed\.$/.test(text) });
    }

    if (typeof output.outcome === 'string' && output.outcome.trim()) {
      outcome = output.outcome.trim();
      needsAttention = isAttentionOutcome(outcome, step.inputInline);
      outcomeStepRunId = step.id;
    }
  }

  if (!outcome && links.length === 0 && statusNotes.length === 0) return null;
  return { outcome, needsAttention, outcomeStepRunId, links, statusNotes };
}
