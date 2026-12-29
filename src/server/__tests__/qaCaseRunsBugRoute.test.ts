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

const mockCreateRunBug = jest.fn();

jest.mock('../services/qaCaseRunService', () => {
  const actual = jest.requireActual<typeof import('../services/qaCaseRunService')>(
    '../services/qaCaseRunService',
  );
  return {
    ...actual,
    createRunBug: (...args: unknown[]) => mockCreateRunBug(...args),
  };
});

const mockGetLatestAdoTestSuite = jest.fn();

jest.mock('../services/adoTestCaseSuiteService', () => {
  const actual = jest.requireActual<typeof import('../services/adoTestCaseSuiteService')>(
    '../services/adoTestCaseSuiteService',
  );
  return {
    ...actual,
    getLatestAdoTestSuite: (...args: unknown[]) => mockGetLatestAdoTestSuite(...args),
  };
});

const mockListAssignableUsers = jest.fn();
const mockListWorkItemStates = jest.fn();
const mockAdoServiceProjects: string[] = [];

jest.mock('../services/azureDevOps', () => {
  const actual = jest.requireActual<typeof import('../services/azureDevOps')>('../services/azureDevOps');
  return {
    ...actual,
    AzureDevOpsService: jest.fn().mockImplementation((project: string) => {
      mockAdoServiceProjects.push(project);
      return {
        listProjectAssignableUsers: (...args: unknown[]) => mockListAssignableUsers(...args),
        listProjectWorkItemStates: (...args: unknown[]) => mockListWorkItemStates(...args),
      };
    }),
  };
});

import qaCaseRunsRouter from '../routes/qaCaseRuns';
import { QaCaseRunInputError } from '../services/qaCaseRunService';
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

  it('passes the chosen assignee email to the service', async () => {
    mockCreateWorkItemBug.mockResolvedValue({
      id: 9877,
      url: 'https://dev.azure.com/org/MyProject/_workitems/edit/9877',
      title: 'Totals are wrong',
    });

    const res = await request(buildApp())
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'Totals are wrong')
      .field('assignedTo', ' grace@example.com ');

    expect(res.status).toBe(201);
    expect(mockCreateWorkItemBug).toHaveBeenCalledWith(
      { fakeAdo: true },
      expect.objectContaining({ assignedTo: 'grace@example.com' }),
    );
  });

  it('leaves the assignee out when none is chosen', async () => {
    mockCreateWorkItemBug.mockResolvedValue({
      id: 9878,
      url: 'https://dev.azure.com/org/MyProject/_workitems/edit/9878',
      title: 'No owner',
    });

    await request(buildApp())
      .post('/api/interviews/work-items/1234/bug?project=MyProject')
      .field('title', 'No owner');

    expect('assignedTo' in mockCreateWorkItemBug.mock.calls[0][1]).toBe(false);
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

describe('POST /api/interviews/ado-test-suites/:suiteId/cases/:localCaseId/run/bug', () => {
  const url = '/api/interviews/ado-test-suites/suite-1/cases/TC-1/run/bug';

  beforeEach(() => {
    jest.clearAllMocks();
    mockState.allowPermission = true;
    mockState.allowProjectAccess = true;
    mockAdoWriteForRequest.mockResolvedValue({ fakeAdo: true });
    mockIsAdoUserAuthError.mockReturnValue(false);
    mockGetLatestAdoTestSuite.mockResolvedValue({ project: 'MyProject' });
  });

  it('passes the chosen assignee to the service', async () => {
    mockCreateRunBug.mockResolvedValue({ id: 'run-1', bugs: [] });

    const res = await request(buildApp()).post(url).send({ assignedTo: 'grace@example.com' });

    expect(res.status).toBe(201);
    expect(mockCreateRunBug).toHaveBeenCalledWith(
      'suite-1',
      'TC-1',
      { fakeAdo: true },
      { assignedTo: 'grace@example.com' },
    );
  });

  it('creates the Bug with no assignee when the body is empty', async () => {
    mockCreateRunBug.mockResolvedValue({ id: 'run-1', bugs: [] });

    const res = await request(buildApp()).post(url);

    expect(res.status).toBe(201);
    expect(mockCreateRunBug).toHaveBeenCalledWith('suite-1', 'TC-1', { fakeAdo: true }, { assignedTo: undefined });
  });

  it('answers 422 with the Azure DevOps message when Azure DevOps refuses the Bug', async () => {
    mockCreateRunBug.mockRejectedValue(
      Object.assign(new Error('TF401232: The user is not valid for this field'), { statusCode: 400 }),
    );

    const res = await request(buildApp()).post(url).send({ assignedTo: 'nobody@example.com' });

    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: 'TF401232: The user is not valid for this field' });
  });

  it('answers 400 when the assignee is not valid', async () => {
    mockCreateRunBug.mockRejectedValue(new QaCaseRunInputError('Assignee must be text'));

    const res = await request(buildApp()).post(url).send({ assignedTo: 42 });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Assignee must be text' });
  });

  it('keeps a 403 from Azure DevOps as access denied, not a refusal', async () => {
    mockCreateRunBug.mockRejectedValue(Object.assign(new Error('Forbidden'), { statusCode: 403 }));

    const res = await request(buildApp()).post(url).send({});

    expect(res.status).toBe(403);
  });
});

describe('GET /api/interviews/work-items/assignable-users', () => {
  const url = '/api/interviews/work-items/assignable-users';

  beforeEach(() => {
    jest.clearAllMocks();
    mockAdoServiceProjects.length = 0;
    mockState.allowPermission = true;
  });

  it('returns the people of the project', async () => {
    mockListAssignableUsers.mockResolvedValue([{ name: 'Ada Lovelace', email: 'ada@example.com' }]);

    const res = await request(buildApp()).get(`${url}?project=MaxView`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ users: [{ name: 'Ada Lovelace', email: 'ada@example.com' }] });
    expect(mockAdoServiceProjects).toEqual(['MaxView']);
  });

  it('requires a project', async () => {
    const res = await request(buildApp()).get(url);

    expect(res.status).toBe(400);
    expect(mockListAssignableUsers).not.toHaveBeenCalled();
  });

  it('returns an empty list for the Apex project without calling Azure DevOps', async () => {
    const res = await request(buildApp()).get(`${url}?project=Apex`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ users: [] });
    expect(mockListAssignableUsers).not.toHaveBeenCalled();
  });

  it('denies a user without QA Lab access', async () => {
    mockState.allowPermission = false;

    const res = await request(buildApp()).get(`${url}?project=MaxView`);

    expect(res.status).toBe(403);
    expect(mockListAssignableUsers).not.toHaveBeenCalled();
  });
});

describe('GET /api/interviews/work-items/states', () => {
  const url = '/api/interviews/work-items/states';

  beforeEach(() => {
    jest.clearAllMocks();
    mockAdoServiceProjects.length = 0;
    mockState.allowPermission = true;
  });

  it('returns the allowed states grouped by work item type for the project', async () => {
    mockListWorkItemStates.mockResolvedValue({
      Bug: ['New', 'In Test'],
      'Production Issue': ['New'],
    });

    const res = await request(buildApp()).get(`${url}?project=MaxView`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      statesByType: { Bug: ['New', 'In Test'], 'Production Issue': ['New'] },
    });
    expect(mockAdoServiceProjects).toEqual(['MaxView']);
  });

  it('requires a project', async () => {
    const res = await request(buildApp()).get(url);

    expect(res.status).toBe(400);
    expect(mockListWorkItemStates).not.toHaveBeenCalled();
  });

  it('returns an empty map for the Apex project without calling Azure DevOps', async () => {
    const res = await request(buildApp()).get(`${url}?project=Apex`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ statesByType: {} });
    expect(mockListWorkItemStates).not.toHaveBeenCalled();
  });

  it('denies a user without QA Lab access', async () => {
    mockState.allowPermission = false;

    const res = await request(buildApp()).get(`${url}?project=MaxView`);

    expect(res.status).toBe(403);
    expect(mockListWorkItemStates).not.toHaveBeenCalled();
  });
});
