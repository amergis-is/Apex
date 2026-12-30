/**
 * A trigger saved on `design-doc.validation-requested`, an event that Apex no longer publishes.
 *
 * No migration touches these rows, so production keeps them. This suite runs the real Playbooks
 * router and services against a real database: the row must stay exactly as saved until a user
 * changes it, only its own project may change it, and it must never start a run.
 */
import express from 'express';
import pg from 'pg';
import request from 'supertest';
import { getSuperAdminEmails } from '../../src/server/utils/superAdmin';
import { createScratchDatabase, ScratchDatabase } from './support/scratch-db';

const REMOVED_EVENT = 'design-doc.validation-requested';
const PROJECT_A = 'Removed Trigger A';
const PROJECT_B = 'Removed Trigger B';
const USER = 'removed-trigger-author';

let scratch: ScratchDatabase;
let client: pg.Client;
let pool: { end: () => Promise<void> };
let engine: typeof import('../../src/server/services/playbookEngine/runtime');
let events: typeof import('../../src/server/services/playbookApexEventService');
let definitionId: string;
let triggerId: string;
const app = express();
const originalDatabaseUrl = process.env.DATABASE_URL;

async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  values: unknown[] = [],
): Promise<T[]> {
  return (await client.query<T>(text, values)).rows;
}

async function saveTrigger(eventType: string): Promise<string> {
  const [row] = await query<{ id: string }>(
    `INSERT INTO playbook_trigger_subscriptions
       (project, definition_id, name, kind, event_type, initiator_user_id, created_by,
        concurrency_policy, dedupe_key_template, input_mapping)
     VALUES ($1, $2, 'Validate on request', 'apex_event', $3, $4, $4,
        'allow', '{event.type}:{event.entityId}', $5) RETURNING id`,
    [PROJECT_A, definitionId, eventType, USER,
      JSON.stringify([{ to: 'documentId', from: { kind: 'event.data', field: 'documentId' } }])],
  );
  return row.id;
}

const storedTrigger = async (id = triggerId) =>
  (await query('SELECT * FROM playbook_trigger_subscriptions WHERE id = $1', [id]))[0];

const count = async (table: 'playbook_runs' | 'playbook_trigger_receipts' | 'playbook_trigger_subscriptions') =>
  Number((await query<{ value: string }>(`SELECT count(*) AS value FROM ${table}`))[0].value);

const triggerBody = (eventType: string) => ({
  definitionId,
  name: 'Renamed',
  kind: 'apex_event',
  eventType,
  dedupeKeyTemplate: '{event.type}:{event.entityId}',
});

const publish = (type: string) => events.publishPlaybookApexEvent({
  project: PROJECT_A,
  // The event type is gone from the union. An old caller or a stored value could still send it.
  type: type as Parameters<typeof events.publishPlaybookApexEvent>[0]['type'],
  entityId: 'doc-1',
  actorUserId: USER,
  data: { documentId: 'doc-1' },
});

beforeAll(async () => {
  scratch = await createScratchDatabase('removedtrigger');
  process.env.DATABASE_URL = scratch.connectionString;
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  /* eslint-disable @typescript-eslint/no-require-imports --
     Loaded after DATABASE_URL points at the scratch database, because the pool binds on import. */
  pool = require('../../src/server/db').default;
  engine = require('../../src/server/services/playbookEngine/runtime');
  events = require('../../src/server/services/playbookApexEventService');
  const router = require('../../src/server/routes/playbooks').default;
  /* eslint-enable @typescript-eslint/no-require-imports */

  const email = getSuperAdminEmails()[0];
  app.use(express.json(), (req, _res, next) => {
    req.user = { profile: { oid: USER, upn: email } };
    next();
  }, router);

  await query('INSERT INTO app_users (oid, display_name, email) VALUES ($1, $1, $2)', [USER, email]);
  for (const project of [PROJECT_A, PROJECT_B]) {
    await query(
      `INSERT INTO project_menu_settings (project, enabled_views) VALUES ($1, '["playbooks"]')`,
      [project],
    );
  }
  const [definition] = await query<{ id: string }>(
    `INSERT INTO playbook_definitions (project, name, created_by) VALUES ($1, 'Has an old trigger', $2) RETURNING id`,
    [PROJECT_A, USER],
  );
  definitionId = definition.id;
  await query(
    `INSERT INTO playbook_definition_versions
       (definition_id, version_number, graph, status, published_by, published_at)
     VALUES ($1, 1, $2, 'published', $3, now())`,
    [definitionId, JSON.stringify({ nodes: [{ id: 'announce', stepType: 'notify', config: { title: 'Ran' } }], edges: [] }), USER],
  );
}, 600_000);

afterAll(async () => {
  await engine?.closeEngineStore();
  await pool?.end();
  await client?.end();
  await scratch?.drop();
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = originalDatabaseUrl;
});

beforeEach(async () => {
  await query('DELETE FROM playbook_trigger_subscriptions');
  triggerId = await saveTrigger(REMOVED_EVENT);
});

describe('the project that owns the saved trigger', () => {
  it('still lists it with its own event', async () => {
    const before = await storedTrigger();
    const res = await request(app).get('/triggers').query({ project: PROJECT_A, definitionId });

    expect(res.status).toBe(200);
    expect(res.body.triggers).toEqual([
      expect.objectContaining({ id: triggerId, eventType: REMOVED_EVENT, enabled: true }),
    ]);
    expect(await storedTrigger()).toEqual(before);
  });

  it('can pause it and resume it, which changes only its state', async () => {
    const before = await storedTrigger();

    const paused = await request(app).post(`/triggers/${triggerId}/pause`).query({ project: PROJECT_A }).send({});
    expect(paused.status).toBe(200);
    expect(await storedTrigger()).toEqual({ ...before, enabled: false, updated_at: expect.any(Date) });

    const resumed = await request(app).post(`/triggers/${triggerId}/resume`).query({ project: PROJECT_A }).send({});
    expect(resumed.status).toBe(200);
    expect(await storedTrigger()).toEqual({ ...before, enabled: true, updated_at: expect.any(Date) });
  });

  it('can delete it', async () => {
    const res = await request(app).delete(`/triggers/${triggerId}`).query({ project: PROJECT_A });

    expect(res.status).toBe(204);
    expect(await storedTrigger()).toBeUndefined();
  });

  it('cannot save the removed event again, and the row does not change', async () => {
    const before = await storedTrigger();
    const rows = await count('playbook_trigger_subscriptions');

    const updated = await request(app)
      .put(`/triggers/${triggerId}`).query({ project: PROJECT_A }).send(triggerBody(REMOVED_EVENT));
    const created = await request(app)
      .post('/triggers').query({ project: PROJECT_A }).send(triggerBody(REMOVED_EVENT));

    expect(updated.status).toBe(400);
    expect(created.status).toBe(400);
    expect(await storedTrigger()).toEqual(before);
    expect(await count('playbook_trigger_subscriptions')).toBe(rows);
  });

  it('can move it to a supported event', async () => {
    const res = await request(app)
      .put(`/triggers/${triggerId}`).query({ project: PROJECT_A }).send(triggerBody('interview.brief-completed'));

    expect(res.status).toBe(200);
    expect(await storedTrigger()).toMatchObject({ event_type: 'interview.brief-completed', name: 'Renamed' });
  });
});

describe('another project, with the same authorised user', () => {
  it('cannot list, pause, resume, change, or delete it', async () => {
    const before = await storedTrigger();
    const inProjectB = { project: PROJECT_B };

    const listed = await request(app).get('/triggers').query({ ...inProjectB, definitionId });
    expect(listed.status).toBe(200);
    expect(listed.body.triggers).toEqual([]);

    for (const action of ['pause', 'resume']) {
      const res = await request(app).post(`/triggers/${triggerId}/${action}`).query(inProjectB).send({});
      expect(res.status).toBe(404);
    }
    const changed = await request(app)
      .put(`/triggers/${triggerId}`).query(inProjectB).send(triggerBody('interview.brief-completed'));
    expect(changed.status).toBe(404);

    // The delete route answers 204 whether or not it matched a row, so the row is the evidence.
    await request(app).delete(`/triggers/${triggerId}`).query(inProjectB);
    expect(await storedTrigger()).toEqual(before);
  });
});

describe('publishing the removed event', () => {
  it('starts no run and stores no receipt, while a supported event on the same Playbook does', async () => {
    const before = await storedTrigger();
    const runs = await count('playbook_runs');
    const receipts = await count('playbook_trigger_receipts');

    await expect(publish(REMOVED_EVENT)).resolves.toEqual({ started: [] });
    expect(await count('playbook_runs')).toBe(runs);
    expect(await count('playbook_trigger_receipts')).toBe(receipts);
    expect(await storedTrigger()).toEqual(before);

    await saveTrigger('interview.brief-completed');
    await expect(publish('interview.brief-completed')).resolves.toEqual({ started: [expect.any(Object)] });
    expect(await count('playbook_runs')).toBe(runs + 1);
  });
});
