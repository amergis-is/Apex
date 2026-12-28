/**
 * Personal scratch to-dos for Agent Home.
 * Mounted at /api/projects/:projectId/home-todos from routes/api.ts.
 */

import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  requirePermission,
  requireProjectAccess,
  resolveRequestProject,
} from '../middleware/rbac';
import { isFeatureEnabled } from '../services/featureFlagService';
import * as homeTodosService from '../services/homeTodosService';
import { HOME_TODOS_FLAG } from '../../shared/types/featureFlags';
import type { CreateHomeTodoInput, PatchHomeTodoInput } from '../../shared/types/homeTodos';
import { getUserId } from '../utils/requestUser';
import { isSuperAdminRequest } from '../utils/superAdmin';
import { homeTodosRoute as route } from './homeTodosRoute';

const router = Router({ mergeParams: true });

function authUserId(req: Request): string {
  return getUserId(req);
}

function requireUserId(req: Request, res: Response, next: NextFunction): void {
  if (!authUserId(req)) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  next();
}

router.use(requireProjectAccess(resolveRequestProject));
router.use(requirePermission('home:view'));
router.use(requireUserId);

router.use(async (req: Request, res: Response, next: NextFunction) => {
  try {
  // @feature-flag:home-todos start winner=enabled
    if (!isSuperAdminRequest(req)) {
      const project = req.params.projectId;
      const userId = authUserId(req);
      const enabled = await isFeatureEnabled(HOME_TODOS_FLAG, { userId, project });
      if (!enabled) {
        // @feature-flag:home-todos disabled-start
        res.status(404).json({ error: 'Not found' });
        return;
        // @feature-flag:home-todos disabled-end
      }
    }
    // @feature-flag:home-todos enabled-start
    next();
    // @feature-flag:home-todos enabled-end
  // @feature-flag:home-todos end
  } catch (err) {
    next(err);
  }
});

router.get(
  '/',
  route(async (req, res) => {
    const items = await homeTodosService.listHomeTodos(authUserId(req), req.params.projectId);
    res.json({ items });
  }),
);

router.post(
  '/',
  route(async (req, res) => {
    const body = (req.body ?? {}) as CreateHomeTodoInput;
    const item = await homeTodosService.createHomeTodo(authUserId(req), req.params.projectId, {
      title: body.title,
    });
    res.status(201).json(item);
  }),
);

router.delete(
  '/completed',
  route(async (req, res) => {
    const deleted = await homeTodosService.clearCompletedHomeTodos(
      authUserId(req),
      req.params.projectId,
    );
    res.json({ deleted });
  }),
);

router.patch(
  '/:id',
  route(async (req, res) => {
    const body = (req.body ?? {}) as PatchHomeTodoInput;
    const item = await homeTodosService.patchHomeTodo(
      authUserId(req),
      req.params.projectId,
      req.params.id,
      { completed: body.completed },
    );
    res.json(item);
  }),
);

router.delete(
  '/:id',
  route(async (req, res) => {
    await homeTodosService.deleteHomeTodo(authUserId(req), req.params.projectId, req.params.id);
    res.status(204).send();
  }),
);

export default router;