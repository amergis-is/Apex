/** @jest-environment node */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { PDFParse } from 'pdf-parse';
import { extractAttachmentText } from '../services/attachmentText';
import { promptWithAttachments } from '../services/attachmentPrompt';
import { materializeInteractiveWorkspace } from '../services/interactiveActorHost/interactiveWorkspaceMaterializer';
import { chatAttachmentContentType } from '../../shared/utils/chatAttachmentFiles';

// The real reader loads its worker with import(), which jest cannot run.
jest.mock('pdf-parse', () => ({ PDFParse: jest.fn() }));
const pdfReader = { getText: jest.fn(), destroy: jest.fn() };

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';

/** A workbook with a features sheet (text, number, date, quoted cell) and an empty sheet. */
async function workbook(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<Types xmlns="${PACKAGE}/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  zip.file('_rels/.rels', `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="MVP Features" sheetId="1" r:id="rId1"/><sheet name="Notes" sheetId="2" r:id="rId2"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', `<styleSheet xmlns="${MAIN}"><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs></styleSheet>`);
  const text = (ref: string, value: string) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
  zip.file('xl/worksheets/sheet1.xml', `<worksheet xmlns="${MAIN}"><sheetData><row r="1">${text('A1', 'Feature')}${text('B1', 'Priority')}${text('C1', 'Due')}</row><row r="2">${text('A2', 'Clause library, shared')}<c r="B2"><v>1</v></c><c r="C2" s="1"><v>46023</v></c></row></sheetData></worksheet>`);
  zip.file('xl/worksheets/sheet2.xml', `<worksheet xmlns="${MAIN}"><sheetData/></worksheet>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('extractAttachmentText', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(PDFParse).mockImplementation(() => pdfReader as unknown as PDFParse);
  });

  it('writes every Excel sheet by name, with quoted cells and readable dates', async () => {
    const text = await extractAttachmentText('excel', await workbook());
    expect(text).toBe(
      '## Sheet: MVP Features\n\nFeature,Priority,Due\n"Clause library, shared",1,2026-01-01\n\n## Sheet: Notes\n\n(empty)',
    );
  });

  it('reads the text of a PDF', async () => {
    pdfReader.getText.mockResolvedValue({ text: 'Contract terms' });
    expect(await extractAttachmentText('pdf', Buffer.from('%PDF'))).toBe('Contract terms');
    expect(pdfReader.destroy).toHaveBeenCalledTimes(1);
  });

  it('says so when a PDF has no text', async () => {
    pdfReader.getText.mockResolvedValue({ text: '\n\n' });
    expect(await extractAttachmentText('pdf', Buffer.from('%PDF'))).toMatch(/This PDF has no text/);
  });

  it('throws for a file that is not a workbook', async () => {
    await expect(extractAttachmentText('excel', Buffer.from('not a workbook'))).rejects.toThrow();
  });
});

describe('a document in the workspace', () => {
  let destination: string;
  beforeEach(async () => {
    destination = await fs.mkdtemp(path.join(os.tmpdir(), 'attachment-text-'));
  });
  afterEach(async () => {
    await fs.rm(destination, { recursive: true, force: true });
  });

  async function place(name: string, bytes: Buffer): Promise<string> {
    const attachment = {
      attachmentId: '11111111-1111-4111-8111-111111111111',
      name,
      contentType: chatAttachmentContentType(name, ''),
      sizeBytes: bytes.byteLength,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      blobRef: { container: 'artifacts', key: 'interactive/file' },
      materializedPath: `.ai-pilot/attachments/turn-1/01-${name}`,
    };
    await materializeInteractiveWorkspace({
      reader: null,
      destination,
      attachments: [attachment],
      readAttachment: async () => bytes,
      signal: new AbortController().signal,
    });
    // Follow the prompt to the text copy, as the agent does.
    const named = /read the text copy: `([^`]+)`/.exec(promptWithAttachments('Look', [attachment]));
    return fs.readFile(path.join(destination, named![1]), 'utf8');
  }

  it('gives the agent the text copy that the prompt names', async () => {
    expect(await place('features.xlsx', await workbook())).toContain('Clause library, shared');
  });

  it('tells the agent when the file could not be read', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await place('broken.xlsx', Buffer.from('not a workbook'))).toMatch(
      /The text of broken\.xlsx could not be read/,
    );
    warn.mockRestore();
  });
});
