import { act, renderHook } from '@testing-library/react';
import { useChatAttachments } from '../useChatAttachments';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function attach(...files: File[]) {
  const { result } = renderHook(() => useChatAttachments());
  await act(async () => { await result.current.addFiles(files); });
  return result.current;
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

describe('useChatAttachments', () => {
  it.each([
    ['features.xlsx', XLSX],
    ['features.xlsx', ''],
    ['contract.pdf', 'application/pdf'],
  ])('sends %s (%p) as unchanged bytes', async (name, type) => {
    const bytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00]);
    const { attachments, attachmentError } = await attach(new File([bytes], name, { type }));
    expect(attachmentError).toBeNull();
    expect(attachments[0]).toMatchObject({ encoding: 'base64', size: 6 });
    expect(attachments[0].type).toMatch(/^application\/(pdf|vnd\.openxml)/);
    expect(Array.from(Buffer.from(attachments[0].content, 'base64'))).toEqual(Array.from(bytes));
  });

  it('sends a CSV file as text when Windows reports it as an Excel file', async () => {
    const { attachments } = await attach(
      new File(['a,b\n1,2'], 'features.csv', { type: 'application/vnd.ms-excel' }),
    );
    expect(attachments[0]).toMatchObject({ type: 'text/csv', content: 'a,b\n1,2', size: 7 });
    expect(attachments[0].encoding).toBeUndefined();
  });

  it.each([
    ['UTF-8 with a byte order mark', [0xef, 0xbb, 0xbf, 0x63, 0x61, 0x66, 0xc3, 0xa9]],
    ['the Windows character set', [0x63, 0x61, 0x66, 0xe9]],
    ['UTF-16', [0xff, 0xfe, 0x63, 0, 0x61, 0, 0x66, 0, 0xe9, 0]],
  ])('reads a CSV file saved as %s and reports the size it sends', async (_label, bytes) => {
    const { attachments } = await attach(
      new File([new Uint8Array(bytes)], 'cafe.csv', { type: 'text/csv' }),
    );
    expect(attachments[0].content).toBe('café');
    expect(attachments[0].size).toBe(byteLength('café'));
  });

  it('refuses a file the agent cannot read and keeps the others', async () => {
    const { attachments, attachmentError } = await attach(
      new File(['x'], 'archive.zip', { type: 'application/zip' }),
      new File(['hello'], 'notes.txt', { type: 'text/plain' }),
    );
    expect(attachments.map((file) => file.name)).toEqual(['notes.txt']);
    expect(attachmentError).toMatch(/cannot read archive\.zip/);
  });

  it('asks for .xlsx when the file is in the old Excel format', async () => {
    const { attachments, attachmentError } = await attach(
      new File(['x'], 'old.xls', { type: 'application/vnd.ms-excel' }),
    );
    expect(attachments).toHaveLength(0);
    expect(attachmentError).toMatch(/Save it as \.xlsx/);
  });
});
