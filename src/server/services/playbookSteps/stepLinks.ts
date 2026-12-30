/**
 * Links to the records a Playbook step created, changed or read, for any integration.
 *
 * A step output keeps them in `links`, and the run page shows them without knowing the step type.
 */
import type { PlaybookConnectorOperation } from '../../../shared/types/playbookConnectors';

export interface PlaybookStepLink {
  label: string;
  url: string;
}

const MAX_LINKS = 50;
const MAX_LABEL_CHARS = 120;
const MAX_URL_CHARS = 2_000;

/** A web page a person can open. An API address opens raw JSON or a sign-in error. */
function webUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length > MAX_URL_CHARS) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.hostname.startsWith('api.') || /\/_apis(\/|$)/i.test(url.pathname)) return null;
    return value.trim();
  } catch {
    return null;
  }
}

/** Keeps the valid links of a list: one for each URL, with a bounded count and label length. */
export function validStepLinks(value: unknown): PlaybookStepLink[] {
  if (!Array.isArray(value)) return [];
  const links = new Map<string, PlaybookStepLink>();
  for (const item of value) {
    const { label, url: rawUrl } = (item ?? {}) as { label?: unknown; url?: unknown };
    const url = webUrl(rawUrl);
    if (!url || links.has(url) || typeof label !== 'string' || !label.trim()) continue;
    const text = label.replace(/\s+/g, ' ').trim();
    links.set(url, { label: text.length > MAX_LABEL_CHARS ? `${text.slice(0, MAX_LABEL_CHARS - 1)}…` : text, url });
    if (links.size === MAX_LINKS) break;
  }
  return [...links.values()];
}

/** What a GitHub or Azure DevOps web address points to, or null when its shape is not known. */
export function recordLabelFromUrl(url: string): string | null {
  const issueComment = /\/(issues|pull)\/(\d+)#(?:issuecomment|discussion_r)/i.exec(url);
  if (issueComment) return `Comment on #${issueComment[2]}`;
  const pullRequest = /\/pull(?:request)?\/(\d+)/i.exec(url);
  if (pullRequest) return `Pull request #${pullRequest[1]}`;
  const issue = /\/issues\/(\d+)/i.exec(url);
  if (issue) return `Issue #${issue[1]}`;
  const workItem = /\/_workitems\/edit\/(\d+)/i.exec(url);
  if (workItem) return `Work item #${workItem[1]}`;
  const release = /\/releases\/tag\/([^/?#]+)/i.exec(url);
  if (release) return `Release ${safeDecode(release[1])}`;
  return null;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Fills `{field}` from the response. Null when the response does not have a field it names. */
function fillLabel(template: string | undefined, data: Record<string, unknown>): string | null {
  if (!template) return null;
  let complete = true;
  const label = template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const value = data[key];
    if ((typeof value === 'string' && value) || typeof value === 'number') return String(value);
    complete = false;
    return '';
  });
  return complete ? label : null;
}

function nestedHref(data: Record<string, unknown>, key: 'html' | 'web'): unknown {
  return (data._links as Record<string, { href?: unknown } | undefined> | undefined)?.[key]?.href;
}

/** Azure DevOps returns the web address of the repository, but not of the pull request itself. */
function adoPullRequestUrl(data: Record<string, unknown>): string | null {
  const root = webUrl((data.repository as { webUrl?: unknown } | undefined)?.webUrl);
  return root && typeof data.pullRequestId === 'number' ? `${root}/pullrequest/${data.pullRequestId}` : null;
}

/**
 * Links in a connector response. A handler can return `links` itself. Otherwise the web address in
 * the response is used, with the operation's `linkLabel` or a label read from the address.
 *
 * A write shows a link even when the address has no known shape, because the record it changed must
 * be reachable. A read shows only addresses with a known shape.
 */
export function connectorResponseLinks(
  text: string,
  operation?: Pick<PlaybookConnectorOperation, 'access' | 'linkLabel'>,
): PlaybookStepLink[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const data = parsed as Record<string, unknown>;
  const links: PlaybookStepLink[] = [...validStepLinks(data.links)];
  const add = (raw: unknown, preferred: string | null) => {
    const url = webUrl(raw);
    if (!url) return;
    const label = preferred ?? recordLabelFromUrl(url) ?? (operation?.access === 'write' ? 'Open the record' : null);
    if (label) links.push({ label, url });
  };
  for (const key of ['pullRequestUrl', 'issueUrl', 'workItemUrl']) add(data[key], null);
  const page = [data.html_url, nestedHref(data, 'html'), nestedHref(data, 'web'), data.htmlUrl, adoPullRequestUrl(data), data.url]
    .find((value) => webUrl(value));
  add(page, fillLabel(operation?.linkLabel, data));
  return validStepLinks(links);
}

const RECORD_LINE = /^[ \t>*_`-]*RECORD[ \t*_`]*:[ \t]*(.+?)[ \t]*\|[ \t]*[<(]?(https?:\/\/[^\s<>()|`*]+)[>)]?.*$/gim;

/** Added to the prompt of an agent that can write outside Apex. `extractRecordLinks` reads the lines back. */
export const RECORD_LINK_INSTRUCTION = [
  'If you create or change a record outside this repository\'s files, such as an issue, a work item, a pull request or a comment, list it at the end of your reply. Use one line for each record, in exactly this form:',
  'RECORD: <short name> | <https link>',
  'List only records that you created or changed. Leave the lines out when there are none.',
].join('\n');

/** The records an agent listed. A URL anywhere else in the reply does not count as a created record. */
export function extractRecordLinks(reply: string): PlaybookStepLink[] {
  return validStepLinks([...reply.matchAll(RECORD_LINE)].map(([, label, url]) => ({
    label: label.replace(/[*_`]/g, '').trim(), url,
  })));
}
