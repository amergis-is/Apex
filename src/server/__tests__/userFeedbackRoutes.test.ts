/**
 * Route tests for /api/user-feedback (issue #335).
 *
 * - userFeedbackService I/O is mocked; its parsing and error class stay real.
 * - The real RBAC middleware runs; its data sources are mocked so permission and
 *   project-assignment gating is exercised end to end.
 */
import request from 'supertest';
import express from 'express';
import userFeedbackRouter from '../routes/userFeedback';

jest.mock('../db/drizzle', () => ({ db: {} }));

jest.mock('../services/userFeedbackService', () => {
  const actual = jest.requireActual('../services/userFeedbackService');
  return {
    ...actual,
    getPromptStatus: jest.fn(),
    recordPromptShown: jest.fn(),
    recordPromptDismissed: jest.fn(),
    submitFeedback: jest.fn(),
  };
});

jest.mock('../services/featureFlagService', () => ({
  isFeatureEnabled: jest.fn(),
}));

jest.mock('../services/rbacService', () => ({
  getUserPermissions: jest.fn(),
}));

jest.mock('../services/userProjectAssignmentService', () => ({
  getAssignmentsForUser: jest.fn(),
}));

jest.mock('../services/groupService', () => ({
  getUserGroupNames: jest.fn().mockResolvedValue([]),
}));

jest.mock('../utils/superAdmin', () => ({
  isSuperAdminRequest: jest.fn().mockReturnValue(false),
}));

const service = jest.requireMock('../services/userFeedbackService') as {
  getPromptStatus: jest.Mock;
  recordPromptShown: jest.Mock;
  recordPromptDismissed: jest.Mock;
  submitFeedback: jest.Mock;
  UserFeedbackError: new (status: 400 | 409, code: string, message: string) => Error;
};
const { isFeatureEnabled: mockIsFeatureEnabled } = jest.requireMock('../services/featureFlagService') as {
  isFeatureEnabled: jest.Mock;
};
const { getUserPermissions: mockGetUserPermissions } = jest.requireMock('../services/rbacService') as {
  getUserPermissions: jest.Mock;
};
const { getAssignmentsForUser: mockGetAssignmentsForUser } = jest.requireMock(
  '../services/userProjectAssignmentService',
) as { getAssignmentsForUser: jest.Mock };

function buildApp(signedIn = true) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (signedIn) {
      (req as unknown as { user: unknown }).user = { profile: { oid: 'user-1', upn: 'dev@example.com' } };
    }
    next();
  });
  app.use('/api/user-feedback', userFeedbackRouter);
  return app;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockGetUserPermissions.mockResolvedValue(new Set(['home:view']));
  mockGetAssignmentsForUser.mockResolvedValue(['proj-alpha']);
  mockIsFeatureEnabled.mockResolvedValue(true);
  service.getPromptStatus.mockResolvedValue({ eligible: true });
  service.recordPromptShown.mockResolvedValue(undefined);
  service.recordPromptDismissed.mockResolvedValue(undefined);
  service.submitFeedback.mockResolvedValue(undefined);
});

describe('GET /api/user-feedback/prompt', () => {
  it('returns eligibility for the signed-in user', async () => {
    const res = await request(buildApp()).get('/api/user-feedback/prompt?project=proj-alpha');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ eligible: true });
    expect(service.getPromptStatus).toHaveBeenCalledWith('user-1');
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith('user-feedback', { userId: 'user-1', project: 'proj-alpha' });
  });

  it('returns 404 and reads nothing when the user-feedback flag is off', async () => {
    mockIsFeatureEnabled.mockResolvedValue(false);
    const res = await request(buildApp()).get('/api/user-feedback/prompt?project=proj-alpha');
    expect(res.status).toBe(404);
    expect(service.getPromptStatus).not.toHaveBeenCalled();
  });

  it('returns 401 when nobody is signed in', async () => {
    const res = await request(buildApp(false)).get('/api/user-feedback/prompt?project=proj-alpha');
    expect(res.status).toBe(401);
  });

  it('returns 403 without the home:view permission', async () => {
    mockGetUserPermissions.mockResolvedValue(new Set());
    const res = await request(buildApp()).get('/api/user-feedback/prompt?project=proj-alpha');
    expect(res.status).toBe(403);
    expect(service.getPromptStatus).not.toHaveBeenCalled();
  });

  it('returns 403 when the project is missing or the user is not assigned to it', async () => {
    expect((await request(buildApp()).get('/api/user-feedback/prompt')).status).toBe(403);
    expect((await request(buildApp()).get('/api/user-feedback/prompt?project=proj-other')).status).toBe(403);
  });

  it('returns 500 when the service fails', async () => {
    service.getPromptStatus.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await request(buildApp()).get('/api/user-feedback/prompt?project=proj-alpha');
    expect(res.status).toBe(500);
  });
});

describe('POST /api/user-feedback/prompt/shown and /dismiss', () => {
  it('records a shown event and returns 204', async () => {
    const res = await request(buildApp()).post('/api/user-feedback/prompt/shown?project=proj-alpha');
    expect(res.status).toBe(204);
    expect(service.recordPromptShown).toHaveBeenCalledWith('user-1');
  });

  it('records a dismissal and returns 204', async () => {
    const res = await request(buildApp()).post('/api/user-feedback/prompt/dismiss?project=proj-alpha');
    expect(res.status).toBe(204);
    expect(service.recordPromptDismissed).toHaveBeenCalledWith('user-1');
  });

  it('returns 404 for both when the flag is off', async () => {
    mockIsFeatureEnabled.mockResolvedValue(false);
    expect((await request(buildApp()).post('/api/user-feedback/prompt/shown?project=proj-alpha')).status).toBe(404);
    expect((await request(buildApp()).post('/api/user-feedback/prompt/dismiss?project=proj-alpha')).status).toBe(404);
    expect(service.recordPromptShown).not.toHaveBeenCalled();
    expect(service.recordPromptDismissed).not.toHaveBeenCalled();
  });
});

describe('POST /api/user-feedback/responses', () => {
  const post = (body: unknown) =>
    request(buildApp()).post('/api/user-feedback/responses?project=proj-alpha').send(body as object);

  it('saves a rating with a comment and returns 201', async () => {
    const res = await post({ rating: 4, comment: '  Helpful.  ' });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ ok: true });
    expect(service.submitFeedback).toHaveBeenCalledWith('user-1', { rating: 4, comment: 'Helpful.' });
  });

  it('saves a rating with no comment', async () => {
    const res = await post({ rating: 1 });
    expect(res.status).toBe(201);
    expect(service.submitFeedback).toHaveBeenCalledWith('user-1', { rating: 1, comment: null });
  });

  it.each([0, 6, 3.5, '4'])('returns 400 for the rating %p and saves nothing', async (rating) => {
    const res = await post({ rating });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('INVALID_RATING');
    expect(service.submitFeedback).not.toHaveBeenCalled();
  });

  it('returns 400 for a comment over 2,000 characters', async () => {
    const res = await post({ rating: 3, comment: 'a'.repeat(2001) });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('COMMENT_TOO_LONG');
    expect(service.submitFeedback).not.toHaveBeenCalled();
  });

  it('returns 409 inside the cooldown', async () => {
    service.submitFeedback.mockRejectedValue(new service.UserFeedbackError(409, 'COOLDOWN', 'Already sent.'));
    const res = await post({ rating: 5 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('COOLDOWN');
  });

  it('returns 404 when the flag is off', async () => {
    mockIsFeatureEnabled.mockResolvedValue(false);
    const res = await post({ rating: 5 });
    expect(res.status).toBe(404);
    expect(service.submitFeedback).not.toHaveBeenCalled();
  });

  it('returns 500 on an unexpected error', async () => {
    service.submitFeedback.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await post({ rating: 5 });
    expect(res.status).toBe(500);
  });
});
