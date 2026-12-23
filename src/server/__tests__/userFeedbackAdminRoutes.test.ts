/**
 * Platform Admin routes for User Feedback (issue #335), mounted through the real
 * platformAdmin router so the super-admin gate is the one production uses.
 */
jest.mock('../middleware/rbac', () => ({
  requireSuperAdmin: jest.fn((_req: unknown, _res: unknown, next: () => void) => next()),
}));
jest.mock('../services/featureFlagService', () => ({
  isFeatureEnabled: jest.fn().mockResolvedValue(true),
  listFlags: jest.fn(),
  getFlag: jest.fn(),
  createFlag: jest.fn(),
  updateFlag: jest.fn(),
  addRule: jest.fn(),
  removeRule: jest.fn(),
  deleteFlag: jest.fn(),
  getFlagAudit: jest.fn(),
}));
jest.mock('../services/observabilityQueryService', () => ({
  queryUserTrail: jest.fn(),
  queryTrace: jest.fn(),
  querySessionOverlay: jest.fn(),
  queryJourneyMap: jest.fn(),
  getCaptureHealth: jest.fn(),
  getSessionTimeline: jest.fn(),
}));
jest.mock('../services/journeyAggregationService', () => ({
  getJourneyAggregationService: jest.fn(() => ({
    reconcileJourneyDays: jest.fn().mockResolvedValue({ daysReconciled: 0, edgesWritten: 0 }),
    runJourneyAggregationCycle: jest.fn(),
  })),
}));
jest.mock('../services/userFeedbackService', () => {
  const actual = jest.requireActual('../services/userFeedbackService');
  return {
    ...actual,
    getFeedbackSummary: jest.fn(),
    getFeedbackTrend: jest.fn(),
    listFeedbackResponses: jest.fn(),
  };
});

import express from 'express';
import request from 'supertest';
import platformAdminRouter from '../routes/platformAdmin';
import { requireSuperAdmin } from '../middleware/rbac';
import {
  encodeFeedbackCursor,
  getFeedbackSummary,
  getFeedbackTrend,
  listFeedbackResponses,
} from '../services/userFeedbackService';
import type {
  UserFeedbackListResponse,
  UserFeedbackSummary,
  UserFeedbackTrend,
} from '../../shared/types/userFeedback';

const mockRequireSuperAdmin = requireSuperAdmin as jest.Mock;
const mockSummary = getFeedbackSummary as jest.MockedFunction<typeof getFeedbackSummary>;
const mockTrend = getFeedbackTrend as jest.MockedFunction<typeof getFeedbackTrend>;
const mockList = listFeedbackResponses as jest.MockedFunction<typeof listFeedbackResponses>;

const BASE = '/api/platform-admin/user-feedback';

function buildApp(options?: { authenticated?: boolean }) {
  const app = express();
  app.use((req, res, next) => {
    if (options?.authenticated === false) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    (req as express.Request & { user?: { profile: { oid: string } } }).user = { profile: { oid: 'super-admin' } };
    next();
  });
  app.use('/api/platform-admin', platformAdminRouter);
  return app;
}

const summary: UserFeedbackSummary = {
  averageRating: 4.2,
  responseCount: 5,
  responseRate: 0.5,
  distribution: { 1: 0, 2: 0, 3: 1, 4: 1, 5: 3 },
};
const trend: UserFeedbackTrend = {
  points: [{ weekStart: '2026-12-14', averageRating: 4.2, responseCount: 5 }],
};
const list: UserFeedbackListResponse = {
  items: [{
    id: '11111111-1111-4111-8111-111111111111',
    rating: 5,
    comment: 'Great',
    createdAt: '2026-12-18 14:00:00.123456+00',
    userName: 'Ada Lovelace',
    userEmail: 'ada@example.com',
  }],
  nextCursor: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  mockRequireSuperAdmin.mockImplementation((_req, _res, next) => next());
  mockSummary.mockResolvedValue(summary);
  mockTrend.mockResolvedValue(trend);
  mockList.mockResolvedValue(list);
});

describe('GET /api/platform-admin/user-feedback/*', () => {
  it('returns the KPIs for a super admin', async () => {
    const res = await request(buildApp()).get(`${BASE}/summary`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(summary);
  });

  it('returns the weekly trend for a super admin', async () => {
    const res = await request(buildApp()).get(`${BASE}/trend`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(trend);
  });

  it('returns the response list and passes the rating, limit, and cursor to the service', async () => {
    const cursor = encodeFeedbackCursor('2026-12-18 14:00:00.123456+00', '11111111-1111-4111-8111-111111111111');
    const res = await request(buildApp()).get(`${BASE}/responses?rating=4&limit=10&cursor=${cursor}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(list);
    expect(mockList).toHaveBeenCalledWith({
      rating: 4,
      limit: 10,
      cursor: { createdAt: '2026-12-18 14:00:00.123456+00', id: '11111111-1111-4111-8111-111111111111' },
    });
  });

  it('uses a page size of 25 with no query', async () => {
    await request(buildApp()).get(`${BASE}/responses`);
    expect(mockList).toHaveBeenCalledWith({ limit: 25 });
  });

  it.each(['rating=0', 'rating=6', 'rating=abc', 'limit=0', 'limit=101', 'cursor=bad'])(
    'returns 400 for %s and reads nothing',
    async (query) => {
      const res = await request(buildApp()).get(`${BASE}/responses?${query}`);
      expect(res.status).toBe(400);
      expect(res.body.code).toMatch(/INVALID_/);
      expect(mockList).not.toHaveBeenCalled();
    },
  );

  it.each(['summary', 'trend', 'responses'])('returns 403 for a user who is not a super admin on /%s', async (path) => {
    mockRequireSuperAdmin.mockImplementation((_req, res) => {
      res.status(403).json({ error: 'Forbidden' });
    });
    const res = await request(buildApp()).get(`${BASE}/${path}`);
    expect(res.status).toBe(403);
    expect(mockSummary).not.toHaveBeenCalled();
    expect(mockTrend).not.toHaveBeenCalled();
    expect(mockList).not.toHaveBeenCalled();
  });

  it.each(['summary', 'trend', 'responses'])('returns 401 when nobody is signed in on /%s', async (path) => {
    const res = await request(buildApp({ authenticated: false })).get(`${BASE}/${path}`);
    expect(res.status).toBe(401);
    expect(mockSummary).not.toHaveBeenCalled();
  });

  it('returns 500 when the service fails', async () => {
    mockSummary.mockRejectedValue(new Error('db down'));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const res = await request(buildApp()).get(`${BASE}/summary`);
    expect(res.status).toBe(500);
  });
});
