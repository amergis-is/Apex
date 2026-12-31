import { Router, type Request, type Response } from 'express';
import {
  UserFeedbackError,
  getFeedbackSummary,
  getFeedbackTrend,
  listFeedbackResponses,
  parseFeedbackListQuery,
} from '../services/userFeedbackService';

/**
 * Platform Admin: User Feedback (issue #335). Mounted by platformAdmin.ts at
 * /user-feedback, after `requireSuperAdmin`, so every route here is super-admin only.
 */
const router = Router();

// GET /api/platform-admin/user-feedback/summary — all-time KPIs.
router.get('/summary', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json(await getFeedbackSummary());
  } catch (err) {
    console.error('[user-feedback] GET /summary error:', err);
    res.status(500).json({ error: 'Failed to load feedback summary' });
  }
});

// GET /api/platform-admin/user-feedback/trend — last 12 weekly buckets.
router.get('/trend', async (_req: Request, res: Response): Promise<void> => {
  try {
    res.json(await getFeedbackTrend());
  } catch (err) {
    console.error('[user-feedback] GET /trend error:', err);
    res.status(500).json({ error: 'Failed to load feedback trend' });
  }
});

// GET /api/platform-admin/user-feedback/responses?rating=&cursor=&limit= — written responses, newest first.
router.get('/responses', async (req: Request, res: Response): Promise<void> => {
  try {
    const query = parseFeedbackListQuery(req.query as Record<string, unknown>);
    res.json(await listFeedbackResponses(query));
  } catch (err) {
    if (err instanceof UserFeedbackError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    console.error('[user-feedback] GET /responses error:', err);
    res.status(500).json({ error: 'Failed to load feedback responses' });
  }
});

export default router;
