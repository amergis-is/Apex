import request from 'supertest';
import express from 'express';
import { HomeTodosError, HOME_TODOS_LIMIT_MESSAGE } from '../../shared/types/homeTodos';
import { HOME_TODOS_FLAG } from '../../shared/types/featureFlags';

const ROLE_PERMISSIONS: Record<string, string[]> = {
  admin: ['home:view'],
  member: ['home:view'],
  viewer: [],
};

let currentRole = 'member';
let currentOid = 'alice';
let assignedProjects = new Set<string>(['MaxView']);
let superAdmin = false;

jest.mock('../middleware/rbac', () => ({
  requirePermission: (...keys: string[]) =>
    (_req: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
      const granted = new Set(ROLE_PERMISSIONS[currentRole]);
      const missing = keys.filter((k) => !granted.has(k));
      if (missing.length > 0) return res.status(403).json({ error: 'Forbidden', missing });
      next();
    },
  requireProjectAccess: (resolve: (req: { params?: { projectId?: string } }) => string | undefined) =>
    (req: { params?: { projectId?: string } }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
      const project = resolve(req);
      if (!project || !assignedProjects.has(project)) {
        return res.status(403).json({ error: 'Forbidden: not assigned to this project' });
      }
      next();
    },
  resolveRequestProject: (req: { params?: { projectId?: string } }) => req.params?.projectId,
}));

jest.mock('../utils/superAdmin', () => ({
  isSuperAdminRequest: () => superAdmin,
}));

const isFeatureEnabled = jest.fn();
jest.mock('../services/featureFlagService', () => ({
  isFeatureEnabled: (...args: unknown[]) => isFeatureEnabled(...args),
}));

const listHomeTodos = jest.fn();
const createHomeTodo = jest.fn();
const patchHomeTodo = jest.fn();
const deleteHomeTodo = jest.fn();
const clearCompletedHomeTodos = jest.fn();

jest.mock('../services/homeTodosService', () => ({
  listHomeTodos: (...args: unknown[]) => listHomeTodos(...args),
  createHomeTodo: (...args: unknown[]) => createHomeTodo(...args),
  patchHomeTodo: (...args: unknown[]) => patchHomeTodo(...args),
  deleteHomeTodo: (...args: unknown[]) => deleteHomeTodo(...args),
  clearCompletedHomeTodos: (...args: unknown[]) => clearCompletedHomeTodos(...args),
}));

import homeTodosRouter from '../routes/homeTodos';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req: { user?: { profile?: { oid?: string } } }, _res, next) => {
    req.user = { profile: { oid: currentOid } };
    next();
  });
  app.use('/api/projects/:projectId/home-todos', homeTodosRouter);
  return app;
}

const base = '/api/projects/MaxView/home-todos';

beforeEach(() => {
  jest.clearAllMocks();
  currentRole = 'member';
  currentOid = 'alice';
  assignedProjects = new Set(['MaxView']);
  superAdmin = false;
  isFeatureEnabled.mockResolvedValue(true);
  listHomeTodos.mockResolvedValue([]);
});

describe('authorization and flag', () => {
  it('denies viewers without home:view', async () => {
    currentRole = 'viewer';
    const res = await request(buildApp()).get(base);
    expect(res.status).toBe(403);
    expect(listHomeTodos).not.toHaveBeenCalled();
  });

  it('returns 404 when the flag is off for non–super-admins', async () => {
    isFeatureEnabled.mockResolvedValue(false);
    const res = await request(buildApp()).get(base);
    expect(res.status).toBe(404);
    expect(isFeatureEnabled).toHaveBeenCalledWith(HOME_TODOS_FLAG, {
      userId: 'alice',
      project: 'MaxView',
    });
    expect(listHomeTodos).not.toHaveBeenCalled();
  });

  it('allows super admins when the flag is off', async () => {
    superAdmin = true;
    isFeatureEnabled.mockResolvedValue(false);
    listHomeTodos.mockResolvedValue([{ id: 't1', title: 'x', completed: false }]);
    const res = await request(buildApp()).get(base);
    expect(res.status).toBe(200);
    expect(isFeatureEnabled).not.toHaveBeenCalled();
  });
});

describe('mutations', () => {
  it('creates a todo', async () => {
    createHomeTodo.mockResolvedValue({ id: 't1', title: 'Ship', completed: false });
    const res = await request(buildApp()).post(base).send({ title: 'Ship' });
    expect(res.status).toBe(201);
    expect(createHomeTodo).toHaveBeenCalledWith('alice', 'MaxView', { title: 'Ship' });
  });

  it('maps LIMIT_REACHED to 409 with code', async () => {
    createHomeTodo.mockRejectedValue(new HomeTodosError(HOME_TODOS_LIMIT_MESSAGE, 'LIMIT_REACHED'));
    const res = await request(buildApp()).post(base).send({ title: 'One more' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('LIMIT_REACHED');
  });

  it('returns 404 when patching another users id', async () => {
    patchHomeTodo.mockRejectedValue(new HomeTodosError('To-do not found', 'NOT_FOUND'));
    const res = await request(buildApp()).patch(`${base}/foreign`).send({ completed: true });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it('clears completed todos before single-id delete route', async () => {
    clearCompletedHomeTodos.mockResolvedValue(2);
    const res = await request(buildApp()).delete(`${base}/completed`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ deleted: 2 });
  });
});