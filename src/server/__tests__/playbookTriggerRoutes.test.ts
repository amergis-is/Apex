/**
 * A trigger can still be saved on an event that Apex no longer publishes. The API refuses to write
 * that event again, and still lets a user list, pause, resume, or delete the saved trigger.
 */
import express from 'express';
import request from 'supertest';

const REMOVED_EVENT = 'design-doc.validation-requested';
const PROJECT = 'Project A';
const saved = {
  id: 'trigger-old',
  project: PROJECT,
  definitionId: 'definition-1',
  name: 'Validate on request',
  enabled: true,
  kind: 'apex_event',
  eventType: REMOVED_EVENT,
  webhookSecret: null,
};

const insertValues = jest.fn();
const updateSet = jest.fn();
const deleteWhere = jest.fn();

jest.mock('../db', () => ({ __esModule: true, default: { end: jest.fn(), on: jest.fn() } }));
jest.mock('../db/drizzle', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => Object.assign(Promise.resolve([saved]), { orderBy: async () => [saved] }),
      }),
    }),
    insert: () => ({
      values: (values: unknown) => {
        insertValues(values);
        return { returning: async () => [{ ...saved, ...(values as object), id: 'trigger-new' }] };
      },
    }),
    update: () => ({
      set: (values: unknown) => {
        updateSet(values);
        return { where: () => ({ returning: async () => [{ ...saved, ...(values as object) }] }) };
      },
    }),
    delete: () => ({ where: async (condition: unknown) => { deleteWhere(condition); } }),
  },
}));

const getUserPermissions = jest.fn();
jest.mock('../services/rbacService', () => ({
  getUserPermissions: (...args: unknown[]) => getUserPermissions(...args),
}));

import playbookTriggersRouter from '../routes/playbookTriggers';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = { profile: { oid: 'author-1' } };
    next();
  });
  app.use('/api/playbooks/triggers', playbookTriggersRouter);
  return app;
}

function triggerBody(eventType: string) {
  return {
    definitionId: 'definition-1',
    name: 'Validate on request',
    kind: 'apex_event',
    eventType,
    dedupeKeyTemplate: '{event.type}:{event.entityId}',
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  getUserPermissions.mockResolvedValue(new Set(['playbooks:view', 'playbooks:triggers:manage']));
});

describe('writing a trigger on an event that Apex no longer publishes', () => {
  it('refuses to create one and inserts no row', async () => {
    const res = await request(buildApp())
      .post('/api/playbooks/triggers')
      .query({ project: PROJECT })
      .send(triggerBody(REMOVED_EVENT));

    expect(res.status).toBe(400);
    expect(res.body.error).toEqual(expect.any(String));
    expect(insertValues).not.toHaveBeenCalled();
  });

  it('refuses to update a trigger to it, including one already saved on it', async () => {
    const res = await request(buildApp())
      .put('/api/playbooks/triggers/trigger-old')
      .query({ project: PROJECT })
      .send(triggerBody(REMOVED_EVENT));

    expect(res.status).toBe(400);
    expect(res.body.error).toEqual(expect.any(String));
    expect(updateSet).not.toHaveBeenCalled();
  });

  it('accepts the same request with a supported event, so the event is the reason for the refusal', async () => {
    const app = buildApp();
    const created = await request(app)
      .post('/api/playbooks/triggers')
      .query({ project: PROJECT })
      .send(triggerBody('interview.brief-completed'));
    const updated = await request(app)
      .put('/api/playbooks/triggers/trigger-old')
      .query({ project: PROJECT })
      .send(triggerBody('interview.brief-completed'));

    expect(created.status).toBe(201);
    expect(updated.status).toBe(200);
    expect(updateSet).toHaveBeenCalledWith(expect.objectContaining({ eventType: 'interview.brief-completed' }));
  });
});

describe('a trigger already saved on that event', () => {
  it('is still listed with its own event', async () => {
    const res = await request(buildApp())
      .get('/api/playbooks/triggers')
      .query({ project: PROJECT, definitionId: 'definition-1' });

    expect(res.status).toBe(200);
    expect(res.body.triggers).toEqual([expect.objectContaining({ id: 'trigger-old', eventType: REMOVED_EVENT })]);
  });

  it.each([['pause', false], ['resume', true]])('can %s without changing its event', async (action, enabled) => {
    const res = await request(buildApp())
      .post(`/api/playbooks/triggers/trigger-old/${action}`)
      .query({ project: PROJECT })
      .send({});

    expect(res.status).toBe(200);
    expect(updateSet).toHaveBeenCalledWith({ enabled, updatedAt: expect.any(String) });
    expect(res.body.eventType).toBe(REMOVED_EVENT);
  });

  it('can be deleted', async () => {
    const res = await request(buildApp())
      .delete('/api/playbooks/triggers/trigger-old')
      .query({ project: PROJECT });

    expect(res.status).toBe(204);
    expect(deleteWhere).toHaveBeenCalledTimes(1);
  });
});
