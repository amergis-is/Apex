/**
 * Who may read the log of a cloud agent that a Playbook step started, and what status they see.
 *
 * Uses the real routes, permission middleware and database. The agent service and the permission
 * lookup are replaced.
 */
const stream = jest.fn();
const observe = jest.fn();
const permissions = new Map<string, string[]>();
jest.mock('../../src/server/services/cursorCloudAgentClient', () => ({
  streamCloudAgentRun: (...args: unknown[]) => stream(...args),
  getCloudAgentRun: (...args: unknown[]) => observe(...args),
}));
jest.mock('../../src/server/services/featureFlagService', () => ({ isFeatureEnabled: async () => true }));
jest.mock('../../src/server/services/telemetry', () => ({ trackEvent: jest.fn() }));
jest.mock('../../src/server/services/rbacService', () => ({
  getUserPermissions: async (user: string, project?: string) => new Set(permissions.get(`${user}@${project}`) ?? []),
}));

import express from 'express';
import request from 'supertest';
import pg from 'pg';
import { createScratchDatabase, type ScratchDatabase } from './support/scratch-db';

const AUTHOR = 'log-author';
const VIEWER = 'log-viewer';
let scratch: ScratchDatabase;
let client: pg.Client;
let pool: pg.Pool;
let app: express.Express;
let cloud: typeof import('../../src/server/services/cloudAgentService');
let ids: { run: string; step: string; session: string; agentRun: string };
let currentUser = AUTHOR;

const one = async (sql: string, values: unknown[]) => (await client.query(sql, values)).rows[0].id as string;

beforeAll(async () => {
  scratch = await createScratchDatabase('playbookcloudlog');
  process.env.DATABASE_URL = scratch.connectionString;
  /* eslint-disable @typescript-eslint/no-require-imports -- bind the pool to the scratch database */
  cloud = require('../../src/server/services/cloudAgentService');
  pool = require('../../src/server/db').default;
  app = express();
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = { profile: { oid: currentUser } };
    next();
  });
  app.use('/api/playbooks', require('../../src/server/routes/playbooks').default);
  /* eslint-enable @typescript-eslint/no-require-imports */
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  for (const oid of [AUTHOR, VIEWER]) {
    await client.query('INSERT INTO app_users (oid, display_name, email) VALUES ($1, $1, $2)', [oid, `${oid}@example.com`]);
  }
  const definition = await one('INSERT INTO playbook_definitions(project,name,created_by) VALUES ($1,$1,$2) RETURNING id', ['Alpha', AUTHOR]);
  const version = await one(`INSERT INTO playbook_definition_versions(definition_id,version_number,graph,status,published_by,published_at)
    VALUES ($1,1,$2,'published',$3,now()) RETURNING id`,
  [definition, JSON.stringify({ nodes: [{ id: 'ship', stepType: 'cloud-agent', config: {} }], edges: [] }), AUTHOR]);
  const run = await one(`INSERT INTO playbook_runs(project,definition_version_id,initiator_user_id,status)
    VALUES ('Alpha',$1,$2,'suspended') RETURNING id`, [version, AUTHOR]);
  const session = await one(`INSERT INTO dev_sessions(project,author_id,status) VALUES ('Alpha',$1,'active') RETURNING id`, [AUTHOR]);
  const agentRun = await one(`INSERT INTO agent_runs(thread_id,project_id,dev_session_id,lane,cloud_agent_managed,status,cloud_agent_identity,dispatch_message_id,timeout_at)
    VALUES ($1,'Alpha',$2,'cloud-agent',true,'running','sdk-agent','sdk-turn',now() + interval '1 hour') RETURNING id`, [session, session]);
  await client.query('UPDATE dev_sessions SET current_run_id=$1 WHERE id=$2', [agentRun, session]);
  const step = await one(`INSERT INTO playbook_step_runs(run_id,step_id,step_type,status,resume_token,agent_run_id)
    VALUES ($1,'ship','cloud-agent','suspended',$2,$3) RETURNING id`, [run, session, agentRun]);
  ids = { run, step, session, agentRun };
}, 600_000);

afterAll(async () => {
  await client?.end();
  await pool?.end();
  await scratch?.drop();
});

beforeEach(() => {
  permissions.clear();
  permissions.set(`${AUTHOR}@Alpha`, ['playbooks:view']);
  permissions.set(`${VIEWER}@Alpha`, ['playbooks:view']);
  permissions.set(`${VIEWER}@Beta`, ['playbooks:view']);
  stream.mockReset().mockImplementation(async function* () {
    yield { id: 'e1', kind: 'assistant', title: 'Agent', detail: 'I will add a test.' };
  });
});

const read = (user: string, project: string, part: string) => {
  currentUser = user;
  return request(app).get(`/api/playbooks/runs/${ids.run}/steps/${ids.step}/${part}`).query({ project });
};

it.each([['the person who started the run', AUTHOR], ['another person who may view the run', VIEWER]])(
  'lets %s read the log', async (_who, user) => {
    const response = await read(user, 'Alpha', 'cloud-agent/stream');
    expect(response.status).toBe(200);
    expect(response.text).toContain('I will add a test.');
    expect(response.text).toContain('stream_end');
  });

it('refuses a person without access, and a run read through another project', async () => {
  permissions.set(`${VIEWER}@Alpha`, []);
  expect((await read(VIEWER, 'Alpha', 'cloud-agent/stream')).status).toBe(403);
  expect((await read(VIEWER, 'Beta', 'cloud-agent/stream')).status).toBe(404);
  expect((await read(VIEWER, 'Beta', 'activity')).status).toBe(404);
  expect(stream).not.toHaveBeenCalled();
});

it('keeps the My Work log and messages limited to the author', async () => {
  await expect(cloud.getCloudAgentActivityStream(ids.session, VIEWER)).rejects.toMatchObject({ status: 404 });
  await expect(cloud.steerCloudAgentRun(ids.session, VIEWER, 'Stop.')).rejects.toMatchObject({ status: 404 });
});

it('reports the saved agent status when the agent has sent no events', async () => {
  const response = await read(VIEWER, 'Alpha', 'activity');
  expect(response.body).toMatchObject({ agentRun: { status: 'running' }, entries: [] });
});

it('says the agent is not ready when it has not started', async () => {
  const queued = await one(`INSERT INTO agent_runs(thread_id,project_id,lane,cloud_agent_managed,status,timeout_at)
    VALUES ($1,'Alpha','cloud-agent',true,'queued',now() + interval '1 hour') RETURNING id`, [ids.session]);
  await client.query('UPDATE playbook_step_runs SET agent_run_id=$1 WHERE id=$2', [queued, ids.step]);
  expect((await read(VIEWER, 'Alpha', 'cloud-agent/stream')).status).toBe(409);
  expect((await read(VIEWER, 'Alpha', 'activity')).body.agentRun.status).toBe('queued');
});
