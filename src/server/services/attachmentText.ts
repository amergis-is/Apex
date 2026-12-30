/**
 * Turns an attached Word, Excel or PDF file into text the agent can read.
 * The readers load on first use, because most turns carry no document.
 */
import type { ChatDocumentKind } from '../../shared/utils/chatAttachmentFiles';

/** A small file can expand to far more text than an agent can use. */
export const MAX_ATTACHMENT_TEXT_CHARS = 2_000_000;

function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    // Excel stores a plain date as midnight UTC.
    return value.toISOString().replace(/T00:00:00\.000Z$/, '');
  }
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function rowText(row: ReadonlyArray<unknown>): string {
  return row.map(cellText).join(',').replace(/,+$/, '');
}

async function excelText(bytes: Buffer): Promise<string> {
  const { default: readExcelFile } = await import('read-excel-file/node');
  const sheets = await readExcelFile(bytes);
  return sheets
    .map(({ sheet, data }) => {
      const rows = data.map(rowText).join('\n').trimEnd();
      return `## Sheet: ${sheet}\n\n${rows || '(empty)'}`;
    })
    .join('\n\n');
}

async function wordText(bytes: Buffer): Promise<string> {
  const mammoth = await import('mammoth');
  return (await mammoth.extractRawText({ buffer: bytes })).value;
}

async function pdfText(bytes: Buffer): Promise<string> {
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: new Uint8Array(bytes) });
  try {
    // The default page marker would make a scanned PDF look as if it had text.
    return (await parser.getText({ pageJoiner: '' })).text;
  } finally {
    await parser.destroy();
  }
}

const READERS: Readonly<Record<ChatDocumentKind, (bytes: Buffer) => Promise<string>>> = {
  word: wordText,
  excel: excelText,
  pdf: pdfText,
};

/** Throws when the file is damaged, locked with a password, or not the kind it claims to be. */
export async function extractAttachmentText(
  kind: ChatDocumentKind,
  bytes: Buffer,
): Promise<string> {
  const text = await READERS[kind](bytes);
  if (!text.trim()) {
    return kind === 'pdf'
      ? '[This PDF has no text. It is probably a scan. Tell the user that you cannot read it.]'
      : '[This file has no text.]';
  }
  return text.length > MAX_ATTACHMENT_TEXT_CHARS
    ? `${text.slice(0, MAX_ATTACHMENT_TEXT_CHARS)}\n\n[The rest of this file was left out because it is too long.]`
    : text;
}

/** Stands in for the text of a file that could not be read, so the agent does not guess at it. */
export function unreadableAttachmentText(name: string): string {
  return `[The text of ${name} could not be read. Tell the user, and ask for the content in another form.]`;
}
