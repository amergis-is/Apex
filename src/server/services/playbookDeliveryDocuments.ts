import { z } from 'zod';

export const DELIVERY_DOCUMENTS_KIND = 'delivery-documents@1';

const markdownPath = z.string().max(240).regex(
  /^(?:[A-Za-z0-9][A-Za-z0-9_.-]*\/)*[A-Za-z0-9][A-Za-z0-9_.-]*\.md$/,
  'Use a repo-relative Markdown file path.',
);

/**
 * The largest package a chat can still revise. A new agent turn receives at most 120,000 characters
 * of the chat (`MAX_TRANSCRIPT_CHARS` in durableInteractiveTurnService), and a longer reply loses
 * its start without a message. The rest of that space holds the summary and the next request.
 * It also keeps every file under the 1 MB that GitHub returns when Apex compares the file in the PR.
 */
export const DELIVERY_PACKAGE_MAX_CHARS = 100_000;

const packageSchema = z.object({
  files: z.array(z.object({
    path: markdownPath,
    markdown: z.string().min(1).refine((text) => text.trim().length > 0),
  }).strict()).min(1).max(3),
}).strict();

export type PlaybookDeliveryDocument = z.infer<typeof packageSchema>['files'][number];

export function parseDeliveryDocuments(text: string): PlaybookDeliveryDocument[] {
  if (text.length > DELIVERY_PACKAGE_MAX_CHARS) {
    throw new Error(
      `The documents use ${text.length.toLocaleString('en-US')} characters. A chat can carry at most ${DELIVERY_PACKAGE_MAX_CHARS.toLocaleString('en-US')} into its next turn. Make the change smaller, or split it into more than one run.`,
    );
  }
  const { files } = packageSchema.parse(JSON.parse(text));
  assertDistinctDeliveryPaths(files);
  return files;
}

export function parseApprovedDeliveryDocuments(
  specification: string | undefined, implementationPlan: string | undefined,
): PlaybookDeliveryDocument[] {
  if (specification === undefined && implementationPlan === undefined) return [];
  if (!specification || !implementationPlan) throw new Error('Provide both approved document packages.');
  const files = [...parseDeliveryDocuments(specification), ...parseDeliveryDocuments(implementationPlan)];
  assertDistinctDeliveryPaths(files);
  return files;
}

function assertDistinctDeliveryPaths(files: readonly PlaybookDeliveryDocument[]): void {
  if (new Set(files.map(({ path }) => path.toLowerCase())).size !== files.length) {
    throw new Error('Approved documents must have distinct file paths.');
  }
}

/** Git and editors can change line endings or add the final newline without changing Markdown. */
export function normalizeDeliveryMarkdown(markdown: string): string {
  return markdown.replace(/\r\n/g, '\n').replace(/\n+$/, '');
}

/**
 * True when two documents differ only in spacing: line endings, spaces at the end of a line, or the
 * number of spaces between words. Indentation and blank lines still count, because they change Markdown.
 */
export function sameDeliveryMarkdown(left: string, right: string): boolean {
  const comparable = (markdown: string) => normalizeDeliveryMarkdown(markdown)
    .replace(/[^\S\n]+$/gm, '')
    .replace(/(\S)[^\S\n]+/g, '$1 ')
    .trimEnd();
  return comparable(left) === comparable(right);
}
