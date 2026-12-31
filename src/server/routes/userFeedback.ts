import { Router, type NextFunction, type Request, type Response } from 'express';
import { requirePermission, requireProjectAccess, resolveRequestProject } from '../middleware/rbac';
import { isFeatureEnabled } from '../services/featureFlagService';
import {
  UserFeedbackError,
  getPromptStatus,
  parseSubmitBody,
  recordPromptDismissed,
  recordPromptShown,
  submitFeedback,
} from '../services/userFeedbackService';
import { USER_FEEDBACK_FLAG } from '../../shared/types/featureFlags';
import { getUserId } from '../utils/requestUser';

const router = Router();

/**
 * One gate for every end-user route. The flag needs a project to evaluate, so
 * the client sends the project it is showing, as it does for the Home dashboard.
 */
async function requireUserFeedbackEnabled(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const project = resolveRequestProject(req);
    if (!project || project === 'all') {
      res.status(400).json({ error: 'project is required' });
      return;
    }
    const enabled = await isFeatureEnabled(USER_FEEDBACK_FLAG, { userId: getUserId(req), project });
    // @feature-flag:user-feedback start winner=enabled
    if (!enabled) {
      // @feature-flag:user-feedback disabled-start
      res.status(404).json({ error: 'Not found' });
      return;
      // @feature-flag:user-feedback disabled-end
    }
    // @feature-flag:user-feedback enabled-start
    next();
    // @feature-flag:user-feedback enabled-end
    // @feature-flag:user-feedback end
  } catch (err) {
    next(err);
  }
}

router.use(
  requirePermission('home:view'),
  requireProjectAccess(resolveRequestProject),
  requireUserFeedbackEnabled,
);

// GET /api/user-feedback/prompt — is this user outside the 30-day cooldown?
router.get('/prompt', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json(await getPromptStatus(getUserId(req)));
  } catch (err) {
    console.error('[user-feedback] GET /prompt error:', err);
    res.status(500).json({ error: 'Failed to read feedback prompt status' });
  }
});

// POST /api/user-feedback/prompt/shown — the prompt was shown (one row per user per UTC day).
router.post('/prompt/shown', async (req: Request, res: Response): Promise<void> => {
  try {
    await recordPromptShown(getUserId(req));
    res.status(204).end();
  } catch (err) {
    console.error('[user-feedback] POST /prompt/shown error:', err);
    res.status(500).json({ error: 'Failed to record feedback prompt' });
  }
});

// POST /api/user-feedback/prompt/dismiss — starts the 30-day cooldown.
router.post('/prompt/dismiss', async (req: Request, res: Response): Promise<void> => {
  try {
    await recordPromptDismissed(getUserId(req));
    res.status(204).end();
  } catch (err) {
    console.error('[user-feedback] POST /prompt/dismiss error:', err);
    res.status(500).json({ error: 'Failed to dismiss feedback prompt' });
  }
});

// POST /api/user-feedback/responses — one rating plus an optional comment.
router.post('/responses', async (req: Request, res: Response): Promise<void> => {
  try {
    const input = parseSubmitBody(req.body);
    await submitFeedback(getUserId(req), input);
    res.status(201).json({ ok: true });
  } catch (err) {
    if (err instanceof UserFeedbackError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    console.error('[user-feedback] POST /responses error:', err);
    res.status(500).json({ error: 'Failed to save feedback' });
  }
});

export default router;
