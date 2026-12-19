jest.mock('../db/drizzle', () => ({ db: {} }));

import {
  createWorkItemBug,
  QaWorkItemBugAdo,
  QaWorkItemBugInputError,
  QaWorkItemBugRejectedError,
} from '../services/qaWorkItemBugService';
import {
  MAX_RUN_ATTACHMENT_BYTES,
  MAX_RUN_ATTACHMENTS,
  MAX_RUN_COMMENT_LENGTH,
} from '../services/qaCaseRunService';
import {
  QA_LAB_BUG_MAX_ATTACHMENT_BYTES,
  QA_LAB_BUG_MAX_ATTACHMENTS,
  QA_LAB_BUG_MAX_DESCRIPTION_LENGTH,
} from '../../shared/types/qaLab';

function makeAdoMock(overrides: Partial<QaWorkItemBugAdo> = {}): jest.Mocked<QaWorkItemBugAdo> {
  return {
    getBugParentFields: jest.fn().mockResolvedValue({
      areaPath: 'Proj\\Area',
      teamProject: 'Proj',
      workItemType: 'Product Backlog Item',
    }),
    uploadWorkItemAttachment: jest.fn().mockImplementation(async (fileName: string) => ({
      id: `att-${fileName}`,
      url: `https://dev.azure.com/org/_apis/wit/attachments/${fileName}`,
    })),
    createBugWorkItem: jest.fn().mockResolvedValue({
      id: 9001,
      url: 'https://dev.azure.com/org/Proj/_workitems/edit/9001',
    }),
    ...overrides,
  } as jest.Mocked<QaWorkItemBugAdo>;
}

describe('qaWorkItemBugService', () => {
  describe('TBI-001 DoD-0 / VT-01: creates Bug as child of parent with no testCaseId', () => {
    it('calls createBugWorkItem once with parentId, parent areaPath, escaped reproStepsHtml, uploaded attachments, and no testCaseId', async () => {
      const ado = makeAdoMock();

      const result = await createWorkItemBug(ado, {
        project: 'Proj',
        parentId: 123,
        title: '  Login fails on Safari  ',
        description: 'Step 1\nStep 2',
        files: [
          { fileName: 'shot1.png', content: Buffer.from('png1') },
          { fileName: 'log.txt', content: Buffer.from('log-data') },
        ],
      });

      expect(ado.getBugParentFields).toHaveBeenCalledWith(123);
      expect(ado.uploadWorkItemAttachment).toHaveBeenCalledTimes(2);
      expect(ado.createBugWorkItem).toHaveBeenCalledTimes(1);

      const callArg = ado.createBugWorkItem.mock.calls[0][0];
      expect(callArg).toEqual({
        title: 'Login fails on Safari',
        reproStepsHtml: '<p>Step 1<br/>Step 2</p>',
        parentId: 123,
        areaPath: 'Proj\\Area',
        attachments: [
          {
            url: 'https://dev.azure.com/org/_apis/wit/attachments/shot1.png',
            fileName: 'shot1.png',
          },
          {
            url: 'https://dev.azure.com/org/_apis/wit/attachments/log.txt',
            fileName: 'log.txt',
          },
        ],
      });
      expect('testCaseId' in callArg).toBe(false);

      expect(result).toEqual({
        id: 9001,
        url: 'https://dev.azure.com/org/Proj/_workitems/edit/9001',
        title: 'Login fails on Safari',
      });
    });
  });

  describe('assignee', () => {
    it('passes the trimmed assignee email to createBugWorkItem', async () => {
      const ado = makeAdoMock();

      await createWorkItemBug(ado, {
        project: 'Proj',
        parentId: 123,
        title: 'Totals are wrong',
        description: '',
        assignedTo: '  grace@example.com ',
        files: [],
      });

      expect(ado.createBugWorkItem.mock.calls[0][0].assignedTo).toBe('grace@example.com');
    });

    it('leaves assignedTo out when the assignee is empty or missing', async () => {
      const ado = makeAdoMock();

      await createWorkItemBug(ado, {
        project: 'Proj',
        parentId: 123,
        title: 'Totals are wrong',
        description: '',
        assignedTo: '   ',
        files: [],
      });

      expect('assignedTo' in ado.createBugWorkItem.mock.calls[0][0]).toBe(false);
    });

    it('rejects an assignee longer than 256 characters before calling Azure DevOps', async () => {
      const ado = makeAdoMock();

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Totals are wrong',
          description: '',
          assignedTo: 'a'.repeat(257),
          files: [],
        }),
      ).rejects.toBeInstanceOf(QaWorkItemBugInputError);
      expect(ado.createBugWorkItem).not.toHaveBeenCalled();
    });
  });

  describe('TBI-001 DoD-1 / VT-02: ADO rejection error wrapping and passthrough', () => {
    it('wraps createBugWorkItem rejection with statusCode 400 in QaWorkItemBugRejectedError preserving original message', async () => {
      const adoErr = Object.assign(new Error('TF401232: Parent type not supported'), {
        statusCode: 400,
      });
      const ado = makeAdoMock({
        createBugWorkItem: jest.fn().mockRejectedValue(adoErr),
      });

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Bug title',
          description: 'Details',
          files: [],
        }),
      ).rejects.toThrow(QaWorkItemBugRejectedError);

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Bug title',
          description: 'Details',
          files: [],
        }),
      ).rejects.toThrow('TF401232: Parent type not supported');
    });

    it('wraps uploadWorkItemAttachment rejection with status 403 in QaWorkItemBugRejectedError preserving original message', async () => {
      const adoErr = Object.assign(new Error('Access denied: missing write permission'), {
        status: 403,
      });
      const ado = makeAdoMock({
        uploadWorkItemAttachment: jest.fn().mockRejectedValue(adoErr),
      });

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Bug title',
          description: '',
          files: [{ fileName: 'a.txt', content: Buffer.from('x') }],
        }),
      ).rejects.toThrow(QaWorkItemBugRejectedError);

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Bug title',
          description: '',
          files: [{ fileName: 'a.txt', content: Buffer.from('x') }],
        }),
      ).rejects.toThrow('Access denied: missing write permission');
    });

    it('wraps getBugParentFields rejection with status 403 in QaWorkItemBugRejectedError', async () => {
      const adoErr = Object.assign(new Error('Forbidden reading parent'), { status: 403 });
      const ado = makeAdoMock({
        getBugParentFields: jest.fn().mockRejectedValue(adoErr),
      });

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Bug title',
          description: '',
          files: [],
        }),
      ).rejects.toThrow(QaWorkItemBugRejectedError);
    });

    it('wraps createBugWorkItem empty-id error starting with "Failed to create Bug" in QaWorkItemBugRejectedError', async () => {
      const ado = makeAdoMock({
        createBugWorkItem: jest.fn().mockRejectedValue(new Error('Failed to create Bug "Bug title"')),
      });

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Bug title',
          description: '',
          files: [],
        }),
      ).rejects.toThrow(QaWorkItemBugRejectedError);
    });

    it('passes status-less network errors through unchanged', async () => {
      const networkErr = new Error('ECONNRESET');
      const ado = makeAdoMock({
        createBugWorkItem: jest.fn().mockRejectedValue(networkErr),
      });

      let caught: unknown;
      try {
        await createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Bug title',
          description: '',
          files: [],
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBe(networkErr);
      expect(caught).not.toBeInstanceOf(QaWorkItemBugRejectedError);
    });
  });

  describe('TBI-001 DoD-2 / VT-03: attachment limits and sequential upload order', () => {
    it('uploads 20 files of 10 MB sequentially in order and passes all 20 attachments', async () => {
      const uploadOrder: string[] = [];
      const ado = makeAdoMock({
        uploadWorkItemAttachment: jest.fn().mockImplementation(async (fileName: string) => {
          uploadOrder.push(fileName);
          return {
            id: `id-${fileName}`,
            url: `https://dev.azure.com/org/_apis/wit/attachments/${fileName}`,
          };
        }),
      });

      const tenMb = Buffer.alloc(MAX_RUN_ATTACHMENT_BYTES);
      const files = Array.from({ length: MAX_RUN_ATTACHMENTS }, (_, i) => ({
        fileName: `file-${i + 1}.bin`,
        content: tenMb,
      }));

      await createWorkItemBug(ado, {
        project: 'Proj',
        parentId: 123,
        title: 'Max attachments bug',
        description: '20 files attached',
        files,
      });

      expect(uploadOrder).toEqual(files.map((f) => f.fileName));
      expect(ado.uploadWorkItemAttachment).toHaveBeenCalledTimes(MAX_RUN_ATTACHMENTS);
      const callArg = ado.createBugWorkItem.mock.calls[0][0];
      expect(callArg.attachments).toHaveLength(MAX_RUN_ATTACHMENTS);
      expect(callArg.attachments[0]).toEqual({
        url: 'https://dev.azure.com/org/_apis/wit/attachments/file-1.bin',
        fileName: 'file-1.bin',
      });
      expect(callArg.attachments[19]).toEqual({
        url: 'https://dev.azure.com/org/_apis/wit/attachments/file-20.bin',
        fileName: 'file-20.bin',
      });
    });

    it('rejects a 21st file with QaWorkItemBugInputError before any upload', async () => {
      const ado = makeAdoMock();
      const files = Array.from({ length: MAX_RUN_ATTACHMENTS + 1 }, (_, i) => ({
        fileName: `f-${i}.txt`,
        content: Buffer.from('a'),
      }));

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Too many files',
          description: '',
          files,
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      expect(ado.getBugParentFields).not.toHaveBeenCalled();
      expect(ado.uploadWorkItemAttachment).not.toHaveBeenCalled();
      expect(ado.createBugWorkItem).not.toHaveBeenCalled();
    });

    it('rejects a file over 10 MB (10 MB + 1 byte) with QaWorkItemBugInputError before any upload', async () => {
      const ado = makeAdoMock();
      const oversized = Buffer.alloc(MAX_RUN_ATTACHMENT_BYTES + 1);

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Oversized file',
          description: '',
          files: [{ fileName: 'big.bin', content: oversized }],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      expect(ado.getBugParentFields).not.toHaveBeenCalled();
      expect(ado.uploadWorkItemAttachment).not.toHaveBeenCalled();
      expect(ado.createBugWorkItem).not.toHaveBeenCalled();
    });

    it('rejects an empty file (0 bytes) with QaWorkItemBugInputError before any upload', async () => {
      const ado = makeAdoMock();

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Empty file',
          description: '',
          files: [{ fileName: 'empty.txt', content: Buffer.alloc(0) }],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      expect(ado.getBugParentFields).not.toHaveBeenCalled();
      expect(ado.uploadWorkItemAttachment).not.toHaveBeenCalled();
      expect(ado.createBugWorkItem).not.toHaveBeenCalled();
    });
  });

  describe('TBI-001 DoD-2 / VT-04: missing parent or wrong project', () => {
    it('throws QaWorkItemBugInputError when getBugParentFields returns null and skips upload and create', async () => {
      const ado = makeAdoMock({
        getBugParentFields: jest.fn().mockResolvedValue(null),
      });

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 999,
          title: 'Missing parent bug',
          description: 'desc',
          files: [{ fileName: 'a.txt', content: Buffer.from('data') }],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 999,
          title: 'Missing parent bug',
          description: 'desc',
          files: [{ fileName: 'a.txt', content: Buffer.from('data') }],
        }),
      ).rejects.toThrow('Parent work item not found');

      expect(ado.uploadWorkItemAttachment).not.toHaveBeenCalled();
      expect(ado.createBugWorkItem).not.toHaveBeenCalled();
    });

    it('throws QaWorkItemBugInputError when parent teamProject differs from input project', async () => {
      const ado = makeAdoMock({
        getBugParentFields: jest.fn().mockResolvedValue({
          areaPath: 'OtherProj\\Area',
          teamProject: 'OtherProj',
          workItemType: 'Product Backlog Item',
        }),
      });

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Wrong project bug',
          description: '',
          files: [{ fileName: 'a.txt', content: Buffer.from('data') }],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Wrong project bug',
          description: '',
          files: [{ fileName: 'a.txt', content: Buffer.from('data') }],
        }),
      ).rejects.toThrow('Parent work item does not belong to this project');

      expect(ado.uploadWorkItemAttachment).not.toHaveBeenCalled();
      expect(ado.createBugWorkItem).not.toHaveBeenCalled();
    });
  });

  describe('TBI-001 DoD-2 / VT-05: description escaping and field validation', () => {
    it('escapes HTML and converts newlines in description', async () => {
      const ado = makeAdoMock();

      await createWorkItemBug(ado, {
        project: 'Proj',
        parentId: 123,
        title: 'XSS test',
        description: 'a <script>x</script>\nb',
        files: [],
      });

      expect(ado.createBugWorkItem.mock.calls[0][0].reproStepsHtml).toBe(
        '<p>a &lt;script&gt;x&lt;/script&gt;<br/>b</p>',
      );
    });

    it('sets reproStepsHtml to empty string for empty or whitespace-only description', async () => {
      const ado = makeAdoMock();

      await createWorkItemBug(ado, {
        project: 'Proj',
        parentId: 123,
        title: 'Empty desc',
        description: '   \n\t  ',
        files: [],
      });

      expect(ado.createBugWorkItem.mock.calls[0][0].reproStepsHtml).toBe('');
    });

    it('rejects empty title, 256-char title, 4001-char description, empty project, and invalid parentId with QaWorkItemBugInputError', async () => {
      const ado = makeAdoMock();

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: '   ',
          description: '',
          files: [],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'a'.repeat(256),
          description: '',
          files: [],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 123,
          title: 'Valid title',
          description: 'd'.repeat(MAX_RUN_COMMENT_LENGTH + 1),
          files: [],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      await expect(
        createWorkItemBug(ado, {
          project: '   ',
          parentId: 123,
          title: 'Valid title',
          description: '',
          files: [],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      await expect(
        createWorkItemBug(ado, {
          project: 'Proj',
          parentId: 0,
          title: 'Valid title',
          description: '',
          files: [],
        }),
      ).rejects.toThrow(QaWorkItemBugInputError);

      expect(ado.getBugParentFields).not.toHaveBeenCalled();
      expect(ado.uploadWorkItemAttachment).not.toHaveBeenCalled();
      expect(ado.createBugWorkItem).not.toHaveBeenCalled();
    });
  });

  it('VT-22: shared bug limits match qaCaseRunService constants', () => {
    expect(QA_LAB_BUG_MAX_ATTACHMENTS).toBe(MAX_RUN_ATTACHMENTS);
    expect(QA_LAB_BUG_MAX_ATTACHMENT_BYTES).toBe(MAX_RUN_ATTACHMENT_BYTES);
    expect(QA_LAB_BUG_MAX_DESCRIPTION_LENGTH).toBe(MAX_RUN_COMMENT_LENGTH);
  });
});
