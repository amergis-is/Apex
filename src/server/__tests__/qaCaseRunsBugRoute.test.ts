import express from 'express';
import request from 'supertest';
import type { RequestHandler } from 'express';

const mockState = {
  allowPermission: true,
  allowProjectAccess: true,
};

jest.mock('../middleware/rbac', () => ({
  requirePermission: jest.fn((): RequestHandler => (_req, res, next) => {
    if (!mockState.allowPermission) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    next();
  }),
  requireProjectAccess: jest.fn((): RequestHandler => (_req, res, next) => {
    if (!mockState.allowProjectAccess) {
      res.status(403).json({ error: 'Forbidden: no project access' });
      return;
    }
    next();
  }),
}));

const mockAdoWriteForRequest = jest.fn();
const mockIsAdoUserAuthError = jest.fn();

jest.mock('../services/adoFactory', () => ({
  adoWriteForRequest: (...args: unknown[]) => mockAdoWriteForRequest(...args),
  isAdoUserAuthError: (...args: unknown[]) => mockIsAdoUserAuthError(...args),
}));

const mockCreateWorkItemBug = jest.fn();

jest.mock('../services/qaWorkItemBugService', () => {
  const actual = jest.requireActual<typeof import('../services/qaWorkItemBugService')>(
    '../services/qaWorkItemBugService',
  );
  return {
    ...actual,
    createWorkItemBug: (...args: unknown[]) => mockCreateWorkItemBug(...args),
  };
});

import qaCaseRunsRouter from '../routes/qaCaseRuns';
import {
  QaWorkItemBugInputError,
  QaWorkItemBugRejectedError,
} from '../services/qaWorkItemBugService';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as { user?: unknown }).user = { profile: { oid: 'user-1', displayName: 'QA User' } };
    next();
  });
  app.use('/api/interviews', qaCaseRunsRouter);
  return app;
}

describe('POST /api/interviews/work-items/:workItemId/bug', () => {
  let infoSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockState.allowPermission = true;
    mockState.allowProjectAccess = true;
    mockAdoWriteForRequest.mockResolvedValue({ fakeAdo: true });
    mockIsAdoUserAuthError.mockReturnValue(false);
    infoSpy = jest.spyOn(console, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    infoSpy.mockRestore();
  });

  it('TBI-002 DoD-0 / PBI-001 AC-0 / VT-06: creates a Bug with title, description and 2 attachments and logs metadata only', async () => {
    mockCreateWorkItemBug.mockResolvedValue({
      id: 9876,
      url: 'https://dev.azure.com/org/MyProject/_workitems/edit/9876',
      title: 'Button crashes on click',
    });

    const app = buildApp();
    const res = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Button crashes on click')
      .field('description', 'Steps to reproduce the crash')
      .attach('files', Buffer.from('png-bytes-1'), 'screen1.png')
      .attach('files', Buffer.from('log-bytes-2'), 'trace.txt');

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: 9876,
      url: 'https://dev.azure.com/org/MyProject/_workitems/edit/9876',
      title: 'Button crashes on click',
    });
    expect(mockAdoWriteForRequest).toHaveBeenCalledWith(expect.anything(), 'MyProject');
    expect(mockCreateWorkItemBug).toHaveBeenCalledWith(
      { fakeAdo: true },
      expect.objectContaining({
        project: 'MyProject',
        parentId: 1234,
        title: 'Button crashes on click',
        description: 'Steps to reproduce the crash',
        files: [
          { fileName: 'screen1.png', content: Buffer.from('png-bytes-1') },
          { fileName: 'trace.txt', content: Buffer.from('log-bytes-2') },
        ],
      }),
    );

    expect(infoSpy).toHaveBeenCalledWith('qa-lab.work-item-bug.created', {
      project: 'MyProject',
      parentId: 1234,
      bugId: 9876,
      attachmentCount: 2,
      userId: 'user-1',
    });
  });

  it('TBI-002 DoD-2 / PBI-001 AC-2 / VT-07: refuses 21 files with 400 and does not call the service', async () => {
    const app = buildApp();
    let req = request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Too many files');

    for (let i = 0; i < 21; i += 1) {
      req = req.attach('files', Buffer.from(`file-${i}`), `f${i}.txt`);
    }

    const res = await req;
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'A Bug can have up to 20 attachments' });
    expect(mockAdoWriteForRequest).not.toHaveBeenCalled();
    expect(mockCreateWorkItemBug).not.toHaveBeenCalled();
  });

  it('TBI-002 DoD-2 / PBI-001 AC-2 / VT-08: refuses a file over 10 MB with 413 and does not call the service', async () => {
    const app = buildApp();
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 0x61);

    const res = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Oversized attachment')
      .attach('files', oversized, 'huge.bin');

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'Attachments can be up to 10 MB' });
    expect(mockAdoWriteForRequest).not.toHaveBeenCalled();
    expect(mockCreateWorkItemBug).not.toHaveBeenCalled();
  });

  it('TBI-002 DoD-2 / VT-09: returns 400 for invalid title, description, workItemId, or empty file without calling the service', async () => {
    const app = buildApp();

    const emptyTitleRes = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', '   ');
    expect(emptyTitleRes.status).toBe(400);
    expect(emptyTitleRes.body).toHaveProperty('error');

    const longTitleRes = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'a'.repeat(256));
    expect(longTitleRes.status).toBe(400);
    expect(longTitleRes.body).toHaveProperty('error');

    const longDescRes = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Valid title')
      .field('description', 'd'.repeat(4001));
    expect(longDescRes.status).toBe(400);
    expect(longDescRes.body).toHaveProperty('error');

    const badIdRes = await request(app)
      .post('/api/interviews/work-items/abc/bug?project=MyProject')
      .field('title', 'Valid title');
    expect(badIdRes.status).toBe(400);
    expect(badIdRes.body).toHaveProperty('error');

    const emptyFileRes = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Valid title')
      .attach('files', Buffer.alloc(0), 'empty.txt');
    expect(emptyFileRes.status).toBe(400);
    expect(emptyFileRes.body).toHaveProperty('error');

    expect(mockAdoWriteForRequest).not.toHaveBeenCalled();
    expect(mockCreateWorkItemBug).not.toHaveBeenCalled();
  });

  it('TBI-002 DoD-1 / PBI-001 AC-1 / VT-10: returns 422 on QaWorkItemBugRejectedError, allows retry, and returns 403 on ADO auth error', async () => {
    mockCreateWorkItemBug
      .mockRejectedValueOnce(new QaWorkItemBugRejectedError('Parent type not allowed'))
      .mockResolvedValueOnce({
        id: 555,
        url: 'https://dev.azure.com/org/MyProject/_workitems/edit/555',
        title: 'Retryable bug',
      });

    const app = buildApp();

    const firstRes = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Retryable bug')
      .field('description', 'Repro');

    expect(firstRes.status).toBe(422);
    expect(firstRes.body).toEqual({ error: 'Parent type not allowed' });
    expect(infoSpy).toHaveBeenCalledWith('qa-lab.work-item-bug.rejected', {
      project: 'MyProject',
      parentId: 1234,
      status: 422,
      attachmentCount: 0,
      userId: 'user-1',
    });

    const retryRes = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Retryable bug')
      .field('description', 'Repro');

    expect(retryRes.status).toBe(201);
    expect(retryRes.body.id).toBe(555);
    expect(mockCreateWorkItemBug).toHaveBeenCalledTimes(2);

    const authErr = new Error('ADO token expired');
    mockIsAdoUserAuthError.mockReturnValueOnce(true);
    mockAdoWriteForRequest.mockRejectedValueOnce(authErr);

    const authRes = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Auth failure bug');

    expect(authRes.status).toBe(403);
    expect(authRes.body).toEqual({ error: 'ADO token expired' });
    expect(infoSpy).toHaveBeenCalledWith('qa-lab.work-item-bug.rejected', {
      project: 'MyProject',
      parentId: 1234,
      status: 403,
      attachmentCount: 0,
      userId: 'user-1',
    });

    mockCreateWorkItemBug.mockRejectedValueOnce(new QaWorkItemBugInputError('Parent work item not found'));
    const inputErrRes = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Missing parent');
    expect(inputErrRes.status).toBe(400);
    expect(inputErrRes.body).toEqual({ error: 'Parent work item not found' });
  });

  it('TBI-002 DoD-2 / PBI-001 AC-3 / VT-11: denies when requirePermission rejects before calling ADO', async () => {
    mockState.allowPermission = false;
    const app = buildApp();

    const res = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Denied bug');

    expect(res.status).toBe(403);
    expect(mockAdoWriteForRequest).not.toHaveBeenCalled();
    expect(mockCreateWorkItemBug).not.toHaveBeenCalled();
  });

  it('TBI-002 DoD-2 / PBI-001 AC-3 / VT-12: denies when requireProjectAccess rejects before calling ADO', async () => {
    mockState.allowProjectAccess = false;
    const app = buildApp();

    const res = await request(app)
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Denied project bug');

    expect(res.status).toBe(403);
    expect(mockAdoWriteForRequest).not.toHaveBeenCalled();
    expect(mockCreateWorkItemBug).not.toHaveBeenCalled();
  });

  it('VT-14: existing case-run attachment route still rejects a second file in one request', async () => {
    const app = buildApp();

    const res = await request(app)
      .post('/api/interviews/ado-test-suites/suite-1/cases/case-1/run/attachments')
      .attach('file', Buffer.from('one'), 'one.txt')
      .attach('file', Buffer.from('two'), 'two.txt');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid upload' });
  });
});
