import express from 'express';
import request from 'supertest';
import type { RequestHandler } from 'express';

const mockState = { deniedPermission: '', allowProjectAccess: true };

jest.mock('../middleware/rbac', () => ({
  requirePermission: jest.fn((permission: string): RequestHandler => (_req, res, next) => {
    if (mockState.deniedPermission === permission) res.status(403).json({ error: 'Forbidden' });
    else next();
  }),
  requireProjectAccess: jest.fn((): RequestHandler => (_req, res, next) => {
    if (mockState.allowProjectAccess) next();
    else res.status(403).json({ error: 'Forbidden: no project access' });
  }),
}));

const mockAdoWriteForRequest = jest.fn();
jest.mock('../services/adoFactory', () => ({
  adoWriteForRequest: (...args: unknown[]) => mockAdoWriteForRequest(...args),
  isAdoUserAuthError: () => false,
}));

const mockIsFeatureEnabled = jest.fn();
jest.mock('../services/featureFlagService', () => ({
  isFeatureEnabled: (...args: unknown[]) => mockIsFeatureEnabled(...args),
}));

const mockRuns = {
  listSuiteRunStatuses: jest.fn(),
  pauseCaseRun: jest.fn(),
  resumeCaseRun: jest.fn(),
  startNewCaseRun: jest.fn(),
  publishCaseRun: jest.fn(),
};
jest.mock('../services/qaCaseRunService', () => ({
  ...jest.requireActual<typeof import('../services/qaCaseRunService')>('../services/qaCaseRunService'),
  listSuiteRunStatuses: (...args: unknown[]) => mockRuns.listSuiteRunStatuses(...args),
  pauseCaseRun: (...args: unknown[]) => mockRuns.pauseCaseRun(...args),
  resumeCaseRun: (...args: unknown[]) => mockRuns.resumeCaseRun(...args),
  startNewCaseRun: (...args: unknown[]) => mockRuns.startNewCaseRun(...args),
  publishCaseRun: (...args: unknown[]) => mockRuns.publishCaseRun(...args),
}));

const mockGetLatestAdoTestSuite = jest.fn();
jest.mock('../services/adoTestCaseSuiteService', () => ({
  ...jest.requireActual<typeof import('../services/adoTestCaseSuiteService')>('../services/adoTestCaseSuiteService'),
  getLatestAdoTestSuite: (...args: unknown[]) => mockGetLatestAdoTestSuite(...args),
}));

jest.mock('../services/azureDevOps', () => ({
  ...jest.requireActual<typeof import('../services/azureDevOps')>('../services/azureDevOps'),
  AzureDevOpsService: jest.fn(),
}));

import qaCaseRunsRouter from '../routes/qaCaseRuns';
import { AdoTestSuiteConflictError } from '../services/adoTestCaseSuiteService';

const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  (req as { user?: unknown }).user = { profile: { oid: 'user-1', displayName: 'QA User' } };
  next();
});
app.use('/api/interviews', qaCaseRunsRouter);

const SUITE = '/api/interviews/ado-test-suites/suite-1';
const RUN = `${SUITE}/cases/TC-1/run`;

beforeEach(() => {
  jest.resetAllMocks();
  mockState.deniedPermission = '';
  mockState.allowProjectAccess = true;
  mockIsFeatureEnabled.mockResolvedValue(true);
  mockGetLatestAdoTestSuite.mockResolvedValue({ id: 'suite-1', project: 'MaxView' });
  mockAdoWriteForRequest.mockResolvedValue({ fakeAdo: true });
});

describe('GET run-statuses', () => {
  it('returns the statuses of the suite', async () => {
    const statuses = [{ localCaseId: 'TC-1', status: 'pass', label: 'Pass', runnable: true, runUrl: null, testCaseUrl: '' }];
    mockRuns.listSuiteRunStatuses.mockResolvedValue(statuses);

    const res = await request(app).get(`${SUITE}/run-statuses?project=MaxView`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ statuses });
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith('qa-lab-test-run-status', { userId: 'user-1', project: 'MaxView' });
  });

  it('needs a project, the flag, planning:qa, project access, and a suite of that project', async () => {
    expect((await request(app).get(`${SUITE}/run-statuses`)).status).toBe(400);

    mockGetLatestAdoTestSuite.mockResolvedValue({ id: 'suite-1', project: 'Other' });
    expect((await request(app).get(`${SUITE}/run-statuses?project=MaxView`)).status).toBe(404);

    mockIsFeatureEnabled.mockResolvedValue(false);
    expect((await request(app).get(`${SUITE}/run-statuses?project=MaxView`)).status).toBe(404);

    mockState.allowProjectAccess = false;
    expect((await request(app).get(`${SUITE}/run-statuses?project=MaxView`)).status).toBe(403);

    mockState.allowProjectAccess = true;
    mockState.deniedPermission = 'planning:qa';
    expect((await request(app).get(`${SUITE}/run-statuses?project=MaxView`)).status).toBe(403);
    expect(mockRuns.listSuiteRunStatuses).not.toHaveBeenCalled();
  });
});

describe('POST pause, resume and new-run', () => {
  it('passes the case and the write client to the service', async () => {
    mockRuns.pauseCaseRun.mockResolvedValue({ id: 'run-1' });
    mockRuns.resumeCaseRun.mockResolvedValue({ id: 'run-1' });

    expect((await request(app).post(`${RUN}/pause?project=MaxView`)).status).toBe(200);
    expect((await request(app).post(`${RUN}/resume?project=MaxView`)).status).toBe(200);
    expect((await request(app).post(`${RUN}/new-run?project=MaxView`)).status).toBe(204);

    expect(mockRuns.pauseCaseRun).toHaveBeenCalledWith('suite-1', 'TC-1', { fakeAdo: true });
    expect(mockRuns.resumeCaseRun)
      .toHaveBeenCalledWith('suite-1', 'TC-1', { fakeAdo: true }, expect.objectContaining({ id: 'user-1' }));
    expect(mockRuns.startNewCaseRun).toHaveBeenCalledWith('suite-1', 'TC-1', { fakeAdo: true });
  });

  it.each(['pause', 'resume', 'new-run'])('refuses %s without interviews:manage or the flag', async (action) => {
    mockState.deniedPermission = 'interviews:manage';
    expect((await request(app).post(`${RUN}/${action}?project=MaxView`)).status).toBe(403);

    mockState.deniedPermission = '';
    mockIsFeatureEnabled.mockResolvedValue(false);
    expect((await request(app).post(`${RUN}/${action}?project=MaxView`)).status).toBe(404);
    expect(mockAdoWriteForRequest).not.toHaveBeenCalled();
  });

  it('answers 409 for a run that changed, and 502 when Azure DevOps fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockRuns.resumeCaseRun.mockRejectedValueOnce(new AdoTestSuiteConflictError('This run is no longer paused in Azure DevOps'));
    const conflict = await request(app).post(`${RUN}/resume?project=MaxView`);
    expect([conflict.status, conflict.body.error]).toEqual([409, 'This run is no longer paused in Azure DevOps']);

    mockRuns.resumeCaseRun.mockRejectedValueOnce(new Error('socket hang up'));
    const failed = await request(app).post(`${RUN}/resume?project=MaxView`);
    expect(failed.status).toBe(502);
    expect(failed.body.error).toMatch(/Finish it in Azure DevOps/);
    errorSpy.mockRestore();
  });
});

describe('POST publish', () => {
  it.each([true, false])('continues an unfinished run only when the flag is on (%s)', async (enabled) => {
    mockIsFeatureEnabled.mockResolvedValue(enabled);
    mockRuns.publishCaseRun.mockResolvedValue({ id: 'run-1' });

    expect((await request(app).post(`${RUN}/publish`)).status).toBe(200);
    expect(mockRuns.publishCaseRun)
      .toHaveBeenCalledWith('suite-1', 'TC-1', { fakeAdo: true }, { continueUnfinished: enabled });
  });
});
