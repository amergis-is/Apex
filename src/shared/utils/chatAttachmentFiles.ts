/**
 * The file types a chat turn can carry. The browser, the API and the interactive host all read
 * this list, so a file that the composer accepts is a file that the agent can open.
 */

export type ChatAttachmentKind = 'text' | 'image' | 'word' | 'excel' | 'pdf';
/** Kinds the agent cannot open directly. The host writes a text copy beside the original. */
export type ChatDocumentKind = Extract<ChatAttachmentKind, 'word' | 'excel' | 'pdf'>;

const DOCUMENT_TYPES: Readonly<
  Record<ChatDocumentKind, { extension: string; contentType: string }>
> = {
  word: {
    extension: '.docx',
    contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  excel: {
    extension: '.xlsx',
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  pdf: { extension: '.pdf', contentType: 'application/pdf' },
};
const DOCUMENT_KINDS = Object.keys(DOCUMENT_TYPES) as ChatDocumentKind[];

/**
 * Text files whose reported type is not `text/*`. Windows reports a CSV file as an Excel file when
 * Excel is installed, and browsers report `.ts` as video.
 */
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.txt', '.md', '.csv', '.tsv', '.json', '.xml', '.yml', '.yaml', '.html', '.css', '.log',
  '.sql', '.js', '.jsx', '.ts', '.tsx', '.py',
]);

/** Value for a file input's `accept`. */
export const CHAT_ATTACHMENT_ACCEPT = [
  ...DOCUMENT_KINDS.flatMap((kind) => [
    DOCUMENT_TYPES[kind].extension,
    DOCUMENT_TYPES[kind].contentType,
  ]),
  ...TEXT_EXTENSIONS,
  'text/*',
  'image/*',
].join(',');

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot).toLowerCase();
}

function baseContentType(contentType: string): string {
  return contentType.split(';', 1)[0].trim().toLowerCase();
}

/** The kind of a file, or null when the agent has no way to read it. */
export function chatAttachmentKind(name: string, contentType: string): ChatAttachmentKind | null {
  const extension = extensionOf(name);
  const type = baseContentType(contentType);
  const document = DOCUMENT_KINDS.find((kind) => DOCUMENT_TYPES[kind].extension === extension)
    ?? DOCUMENT_KINDS.find((kind) => DOCUMENT_TYPES[kind].contentType === type);
  if (TEXT_EXTENSIONS.has(extension)) return 'text';
  if (document) return document;
  if (type.startsWith('image/')) return 'image';
  return type.startsWith('text/') ? 'text' : null;
}

export function isChatDocumentKind(kind: ChatAttachmentKind | null): kind is ChatDocumentKind {
  return kind !== null && kind in DOCUMENT_TYPES;
}

/** The type to store for a file, in place of a type the browser reported wrongly. */
export function chatAttachmentContentType(name: string, contentType: string): string {
  const kind = chatAttachmentKind(name, contentType);
  if (isChatDocumentKind(kind)) return DOCUMENT_TYPES[kind].contentType;
  if (kind === 'text' && !baseContentType(contentType).startsWith('text/')) {
    return extensionOf(name) === '.csv' ? 'text/csv' : 'text/plain';
  }
  return contentType;
}

/** Path of the text copy that is written beside a document. */
export function chatAttachmentTextPath(path: string, kind: ChatDocumentKind): string {
  const { extension } = DOCUMENT_TYPES[kind];
  return path.toLowerCase().endsWith(extension)
    ? `${path.slice(0, -extension.length)}.txt`
    : `${path}.txt`;
}

/** What to tell the user about a file that {@link chatAttachmentKind} does not know. */
export function unsupportedAttachmentMessage(name: string): string {
  return extensionOf(name) === '.xls'
    ? `${name} is in the old Excel format. Save it as .xlsx and attach it again.`
    : `The agent cannot read ${name}. Attach an Excel (.xlsx), Word (.docx), PDF, CSV, text or image file.`;
}
