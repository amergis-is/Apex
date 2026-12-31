/**
 * What a person reads of an agent reply that carries a proposal.
 *
 * Such a reply ends with a fenced json block for Apex and the approval marker. Apex shows the
 * proposal as a document, so the chat leaves the block out. The stored message keeps it, because
 * later turns and later steps need it.
 */

import { stripRunContextBlock } from './playbookRunContextBlock';

export const PROPOSAL_READY_TEXT = 'The proposal is ready for review.';

/** Proposal kinds whose json block Apex shows as a document. */
const DOCUMENT_JSON_KINDS: ReadonlySet<string> = new Set(['github-issues@1', 'delivery-documents@1']);

export function hidesProposalJson(kind: unknown): boolean {
  return typeof kind === 'string' && DOCUMENT_JSON_KINDS.has(kind);
}

// A line break inside a json string is written as \n, so only the block itself starts a line.
const JSON_FENCE = /^```json[ \t]*$/gm;
const CLOSING_FENCE = /\n```[ \t]*(?:\n|$)/;
const MARKER = /^[\s>*_`#-]*READY[ \t]+FOR[ \t]+APPROVAL[\s*_`.!]*$/i;
/** The marker or the opening fence while only its first characters have arrived. */
const PARTIAL_TAIL = /\n?(?:`{1,3}(?:j|js|jso|json)?|READY(?:[ \t]+F(?:O(?:R(?:[ \t]+A[A-Z]*)?)?)?)?)[ \t]*$/;

function lastJsonFence(text: string): { start: number; body: string } | null {
  const matches = [...text.matchAll(JSON_FENCE)];
  const last = matches[matches.length - 1];
  if (!last) return null;
  const start = last.index ?? 0;
  return { start, body: text.slice(start + last[0].length) };
}

/** A finished reply without its closing json block and marker. Any other reply comes back as it is. */
export function proposalDisplayText(reply: string, hideJson: boolean): string {
  const text = stripRunContextBlock(reply);
  const fence = lastJsonFence(text);
  if (!fence) {
    const lines = text.trimEnd().split('\n');
    return MARKER.test(lines[lines.length - 1]) ? lines.slice(0, -1).join('\n').trim() : text;
  }
  const closing = CLOSING_FENCE.exec(fence.body);
  const rest = closing ? fence.body.slice(closing.index + closing[0].length).trim() : null;
  if (rest === null) return text;
  const marked = MARKER.test(rest);
  if (!marked && !(hideJson && rest === '')) return text;
  if (marked && !hideJson) return text.slice(0, text.lastIndexOf(rest)).trim();
  return text.slice(0, fence.start).trim() || PROPOSAL_READY_TEXT;
}

/** What the agent is writing now, in words, for the json it has streamed so far. */
function writingLabel(json: string): string {
  const paths = [...json.matchAll(/"path"\s*:\s*"((?:[^"\\]|\\.)+)"/g)];
  const path = paths[paths.length - 1]?.[1];
  if (path) return `Writing ${path}`;
  const titles = [...json.matchAll(/"title"\s*:\s*"((?:[^"\\]|\\.)+)"/g)];
  if (titles.length > 1) return `Writing related issue ${titles.length - 1}`;
  return titles.length === 1 ? 'Writing the issue' : 'Writing the proposal';
}

/** The readable part of a reply that is still arriving, and what the agent writes for Apex. */
export function streamingProposalText(text: string): { text: string; writing: string | null } {
  const fence = lastJsonFence(text);
  if (!fence) return { text: text.replace(PARTIAL_TAIL, ''), writing: null };
  const closing = CLOSING_FENCE.exec(fence.body);
  if (!closing) return { text: text.slice(0, fence.start).trimEnd(), writing: writingLabel(fence.body) };
  const rest = fence.body.slice(closing.index + closing[0].length).trim();
  if (rest && !MARKER.test(rest) && !PARTIAL_TAIL.test(rest)) return { text, writing: null };
  return { text: text.slice(0, fence.start).trimEnd(), writing: 'Preparing the proposal for review' };
}
