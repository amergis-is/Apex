/**
 * The notes and pinned commits that agent steps of one Playbook run share.
 * Uses the real engine and database. No agent runs: the test supplies each reply and its events.
 */
const threads = new Map<string, Array<{ id: string; role: string; text: string; ts: string }>>();
const tips = new Map<string, string>();
const notify = jest.fn(async (..._args: unknown[]) => ({ id: 'notice' }));
const threadOwners = new Map<string, string>();
const lost = new Set<string>();
const ADMIN = 'context-admin';
jest.mock('../../src/server/services/featureFlagService', () => ({
  isFeatureEnabled: async () => false,
  isFlagEnabledForWholeProject: async () => false,
}));
jest.mock('../../src/server/services/telemetry', () => ({ trackEvent: jest.fn(), trackAgentError: jest.fn() }));
jest.mock('../../src/server/services/admissionGovernorService', () => ({ runAdmissionCycle: jest.fn() }));
jest.mock('../../src/server/services/notificationService', () => ({ createNotification: (...args: unknown[]) => notify(...args) }));
jest.mock('../../src/server/services/skillSignalService', () => ({ emitSkillSignal: jest.fn(), emitSkillSignalLater: jest.fn() }));
jest.mock('../../src/server/services/rbacService', () => ({
  ...jest.requireActual('../../src/server/services/rbacService'),
  getUserPermissions: async (userId: string) => new Set(lost.has(userId) ? [] : ['playbooks:run', 'playbooks:view', 'playbooks:author', 'chat:use', ...(userId === 'context-admin' ? ['playbooks:admin'] : [])]),
}));
jest.mock('../../src/server/services/repoCacheService', () => ({
  ...jest.requireActual('../../src/server/services/repoCacheService'),
  readRemoteBranchTip: async ({ repo, branch }: { repo: string; branch: string }) => {
    const tip = tips.get(`${repo}@${branch}`);
    if (tip === 'unreachable') throw new Error('network');
    return tip ?? null;
  },
  readRemoteDefaultBranchTip: async () => null,
}));
jest.mock('../../src/server/services/repoRead/pinRefs', () => ({
  pinGroundingCommit: async () => undefined, unpinGroundingCommitIfUnused: async () => undefined,
}));
jest.mock('../../src/server/services/chatAgentService', () => ({
  createThread: async (userId: string) => {
    const id = require('node:crypto').randomUUID();
    threadOwners.set(id, userId);
    threads.set(id, []);
    return { id, workspaceDir: 'none', messages: [] };
  },
  getThread: async (id: string) => ({ id, messages: threads.get(id) ?? [] }),
  hydrateThread: async () => undefined,
  ensureThreadHarnessArea: async () => undefined,
  isOutputWorkspaceReadable: () => true,
  readOutputValidationScorecard: () => null,
  readOutputValidationScorecardMd: () => null,
}));

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createScratchDatabase, type ScratchDatabase } from './support/scratch-db';

const USER = 'context-user';
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_MOVED = 'c'.repeat(40);

let scratch: ScratchDatabase;
let client: pg.Client;
let pool: pg.Pool;
let runs: typeof import('../../src/server/services/playbookRunService');
let events: typeof import('../../src/server/services/playbookTerminalEventService');
let chat: typeof import('../../src/server/services/playbookSteps/agentTaskChat');
let actions: typeof import('../../src/server/services/playbookRunActionService');
let context: typeof import('../../src/server/services/playbookRunContextService');

beforeAll(async () => {
  scratch = await createScratchDatabase('playbookcontext');
  process.env.DATABASE_URL = scratch.connectionString;
  /* eslint-disable @typescript-eslint/no-require-imports -- bind the pool to the scratch database */
  runs = require('../../src/server/services/playbookRunService');
  events = require('../../src/server/services/playbookTerminalEventService');
  chat = require('../../src/server/services/playbookSteps/agentTaskChat');
  actions = require('../../src/server/services/playbookRunActionService');
  context = require('../../src/server/services/playbookRunContextService');
  pool = require('../../src/server/db').default;
  /* eslint-enable @typescript-eslint/no-require-imports */
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  await client.query('INSERT INTO app_users (oid, display_name, email) VALUES ($1, $1, $2), ($3, $3, $4)', [USER, 'context@example.com', ADMIN, 'admin@example.com']);
}, 600_000);

afterAll(async () => {
  await client?.end();
  await require('../../src/server/services/playbookEngine/runtime').closeEngineStore();
  await pool?.end();
  await scratch?.drop();
});

beforeEach(() => {
  tips.clear();
  tips.set('main-repo@main', SHA_A);
  tips.set('other-repo@develop', SHA_B);
  lost.clear();
  notify.mockClear();
});

const newProject = () => `Context ${randomUUID()}`;

async function addRepository(project: string, repo: string, branch: string, isDefault: boolean) {
  await client.query(`INSERT INTO project_skill_settings (project,skill_provider,skill_repo,skill_branch,friendly_name,is_default)
    VALUES ($1,'ado',$2,$3,$2,$4)`, [project, repo, branch, isDefault]);
}

type Config = Record<string, unknown>;
const agent = (id: string, config: Config = {}, stepType = 'cursor-agent') => ({
  id, stepType, title: `Step ${id}`, config: { prompt: `Do ${id}.`, mcpProfile: 'repository-read-only', ...config },
});

async function start(project: string, nodes: Array<ReturnType<typeof agent>>) {
  const definitionId = (await client.query(
    'INSERT INTO playbook_definitions(project,name,created_by) VALUES ($1,$2,$3) RETURNING id', [project, randomUUID(), USER],
  )).rows[0].id as string;
  const edges = nodes.slice(1).map((node, index) => ({ from: nodes[index].id, to: node.id }));
  await client.query(`INSERT INTO playbook_definition_versions(definition_id,version_number,graph,status,published_by,published_at)
    VALUES ($1,1,$2,'published',$3,now())`, [definitionId, JSON.stringify({ nodes, edges }), USER]);
  const { runId } = await runs.startRun({ project, definitionId, initiatorUserId: USER });
  return { runId, definitionId };
}

async function step(runId: string, stepId: string) {
  return (await client.query(`SELECT s.*, a.thread_id, a.execution_snapshot->>'prompt' AS prompt
    FROM playbook_step_runs s LEFT JOIN agent_runs a ON a.id=s.agent_run_id
    WHERE s.run_id=$1 AND s.step_id=$2`, [runId, stepId])).rows[0];
}
const runStatus = async (runId: string) =>
  (await client.query('SELECT status FROM playbook_runs WHERE id=$1', [runId])).rows[0].status as string;
const contextRow = async (runId: string) =>
  (await client.query('SELECT * FROM playbook_run_contexts WHERE run_id=$1', [runId])).rows[0];
const metrics = async (runId: string, stepId: string) => (await client.query(
  'SELECT m.* FROM playbook_step_metrics m JOIN playbook_step_runs s ON s.id=m.step_run_id WHERE m.run_id=$1 AND s.step_id=$2',
  [runId, stepId],
)).rows[0];

const block = (report: Record<string, unknown>) => `<run-context>\n${JSON.stringify(report)}\n</run-context>`;

async function finish(runId: string, stepId: string, reply: string, files: string[] = []) {
  const row = await step(runId, stepId);
  expect(row.status).toBe('suspended');
  for (const [index, path] of files.entries()) {
    await client.query(`INSERT INTO agent_run_events
      (event_id,thread_id,run_id,source_instance,sequence,event_timestamp,event_type,phase,status,event)
      SELECT gen_random_uuid(),$1,$2,'test',$3,now(),e.event_type,e.phase,'running',$4
      FROM (VALUES ('progress','execution')) AS e(event_type,phase)`,
      [row.thread_id, row.agent_run_id, index + 10, JSON.stringify({ type: 'tool_call', toolName: 'Read', input: { path } })]);
  }
  threads.get(row.thread_id)!.push({ id: randomUUID(), role: 'agent', text: reply, ts: new Date().toISOString() });
  await client.query(`UPDATE agent_runs SET status='completed', started_at=now() - interval '90 seconds', updated_at=now() WHERE id=$1`, [row.agent_run_id]);
  await events.handleTerminalAgentRunEvent({
    runId: row.agent_run_id, threadId: row.thread_id, eventId: randomUUID(), sourceInstance: 'test',
    timestamp: new Date().toISOString(), sequence: 1, type: 'done', phase: 'completion', status: 'completed', event: { type: 'done' },
  });
}

const REPORT = block({
  facts: [{ text: 'Exports use CSV', source: 'src/export.ts' }], decisions: ['Keep CSV'],
  testCommands: ['npm run test:export'], openQuestions: ['Which row limit?'],
});

it('leaves a version without Brief or Fresh as it was, and still measures its steps', async () => {
  const project = newProject();
  await addRepository(project, 'main-repo', 'main', true);
  const { runId } = await start(project, [agent('one'), agent('two')]);
  expect(await contextRow(runId)).toMatchObject({ repository_pins: { 'ado:main-repo': { sha: SHA_A } } });
  expect((await step(runId, 'one')).prompt).toBe('Do one.');
  await finish(runId, 'one', 'Found it.', ['src/a.ts']);
  expect((await step(runId, 'two')).prompt).toBe('Do two.');
  expect(await metrics(runId, 'one')).toMatchObject({ context_mode: null, context_chars: 0, files_read: ['src/a.ts'], agent_ms: '90000' });
  expect((await contextRow(runId)).entries.one.report).toBe('not-requested');
});

it('gives a Brief step what the steps before it found, and keeps the block out of the output', async () => {
  const project = newProject();
  await addRepository(project, 'main-repo', 'main', true);
  const { runId } = await start(project, [agent('one', { runContext: 'brief' }), agent('two', { runContext: 'brief' }), agent('three', { runContext: 'brief' })]);
  await finish(runId, 'one', `Found it.\n\n${REPORT}`, ['src/a.ts', 'src/b.ts']);
  expect((await step(runId, 'one')).output_inline.output).toBe('Found it.');
  const { prompt } = await step(runId, 'two');
  for (const text of ['Exports use CSV (source: src/export.ts) [Step one]', 'Keep CSV', 'npm run test:export', 'Which row limit?', 'src/a.ts', `commit ${SHA_A}`]) {
    expect(prompt).toContain(text);
  }
  await finish(runId, 'two', `Done.\n${block({ answeredQuestions: ['Which row limit?'] })}`, ['src/b.ts', 'src/c.ts']);
  expect((await step(runId, 'three')).prompt).not.toContain('Which row limit?');
  expect(await metrics(runId, 'two')).toMatchObject({ context_mode: 'brief', files_read: ['src/b.ts', 'src/c.ts'], files_read_before: 1 });
  await finish(runId, 'three', 'No block here.');
  expect(await runStatus(runId)).toBe('completed');
  await context.collectRunContext(runId);
  expect((await contextRow(runId)).entries.three.report).toBe('missing');
});

it('gives a Fresh step only the inputs it selects', async () => {
  const { runId } = await start(newProject(), [
    agent('one', { runContext: 'brief' }), agent('two', { runContext: 'fresh' }),
    agent('three', { runContext: 'fresh', runContextInputs: ['testCommands'] }),
  ]);
  await finish(runId, 'one', `Found it.\n${REPORT}`);
  const two = await step(runId, 'two');
  expect(two.prompt).not.toContain('Keep CSV');
  expect(two.prompt).not.toContain('## Run notes');
  await finish(runId, 'two', 'Reviewed.');
  const three = await step(runId, 'three');
  expect(three.prompt).toContain('npm run test:export');
  expect(three.prompt).not.toContain('Keep CSV');
});

it('gives the notes when the store could not be created at run start', async () => {
  const { runId } = await start(newProject(), [agent('one', { runContext: 'brief' }), agent('two', { runContext: 'brief' })]);
  await client.query('DELETE FROM playbook_run_contexts WHERE run_id=$1', [runId]);
  await finish(runId, 'one', 'Found it.');
  expect((await step(runId, 'two')).prompt).toContain('<run-context>');
  expect(await contextRow(runId)).toBeDefined();
});

it('works without a repository', async () => {
  const { runId } = await start(newProject(), [agent('one', { runContext: 'brief' }), agent('two', { runContext: 'brief' })]);
  expect((await contextRow(runId)).repository_pins).toEqual({});
  await finish(runId, 'one', `Found it.\n${REPORT}`);
  const { prompt } = await step(runId, 'two');
  expect(prompt).toContain('Keep CSV');
  expect(prompt).not.toContain('### Repositories');
});

it('pins every repository once, and keeps the commits after the branches move', async () => {
  const project = newProject();
  await addRepository(project, 'main-repo', 'main', true);
  await addRepository(project, 'other-repo', 'develop', false);
  const { runId } = await start(project, [agent('one', { runContext: 'brief' }), agent('talk', { runContext: 'brief', reviewByInitiator: true }, 'interactive-agent')]);
  tips.set('main-repo@main', SHA_MOVED);
  tips.set('other-repo@develop', SHA_MOVED);
  await finish(runId, 'one', `Found it.\n${REPORT}`);
  const talk = await step(runId, 'talk');
  expect(talk.prompt).toContain(`main-repo, branch main: commit ${SHA_A}`);
  expect(talk.prompt).toContain(`other-repo, branch develop: commit ${SHA_B}`);
  // The chat reads the pinned commit through the grounding of its thread.
  const { rows } = await client.query('SELECT repository, grounded_sha FROM run_groundings WHERE run_id=$1', [talk.thread_id]);
  expect(rows).toEqual([{ repository: 'main-repo', grounded_sha: SHA_A }]);

  // A repository that leaves the project is not shown again.
  await client.query(`DELETE FROM project_skill_settings WHERE project=$1 AND skill_repo='other-repo'`, [project]);
  await finish(runId, 'talk', 'Which format?');
  await chat.sendInteractiveTurn({ runId, stepRunId: talk.id, userId: USER, message: 'CSV.' });
  const next = await step(runId, 'talk');
  expect(next.prompt).toContain('Keep CSV');
  expect(next.prompt).not.toContain('other-repo');

  // The assignee loses access: no further turn starts.
  await finish(runId, 'talk', 'One more question?');
  lost.add(USER);
  await expect(chat.sendInteractiveTurn({ runId, stepRunId: talk.id, userId: USER, message: 'Yes.' })).rejects.toThrow('can no longer run');
  expect((await step(runId, 'talk')).agent_run_id).toBeNull();
});

it('stops before the agent when the repository cannot be pinned, and Retry continues with one agent', async () => {
  const project = newProject();
  await addRepository(project, 'main-repo', 'main', true);
  tips.set('main-repo@main', 'unreachable');
  const { runId } = await start(project, [agent('one', { runContext: 'brief' })]);
  const blocked = await step(runId, 'one');
  expect(blocked).toMatchObject({ status: 'failed_retryable', agent_run_id: null });
  tips.set('main-repo@main', SHA_A);
  await actions.retryPlaybookStep({ project, runId, stepRunId: blocked.id, actorUserId: USER });
  expect((await step(runId, 'one')).prompt).toContain(`commit ${SHA_A}`);
});

it('records what does not fit', async () => {
  const facts = Array.from({ length: 40 }, (_, index) => ({ text: `Fact ${index} ${'x'.repeat(500)}`, source: 'a.ts' }));
  const { runId } = await start(newProject(), [agent('one', { runContext: 'brief' }), agent('two', { runContext: 'brief' })]);
  await finish(runId, 'one', `Found it.\n${block({ facts })}`);
  expect((await step(runId, 'two')).prompt).toMatch(/Left out because of the size limit: \d+ facts/);
  const measured = await metrics(runId, 'two');
  expect(measured.context_chars).toBeLessThanOrEqual(12_000);
  expect(measured.context_omitted[0]).toMatchObject({ section: 'facts', count: expect.any(Number) });
  expect((await contextRow(runId)).entries.one.facts).toHaveLength(40);
});

const runUsers = async (runId: string) =>
  (await client.query('SELECT initiator_user_id AS initiator, acting_user_id AS acting FROM playbook_runs WHERE id=$1', [runId])).rows[0];
const threadUser = async (runId: string, stepId: string) => threadOwners.get((await step(runId, stepId)).thread_id);

it('stops before the agent when the initiator lost access, and an administrator takes the run over', async () => {
  const project = newProject();
  const { runId } = await start(project, ['one', 'two', 'three'].map((id) => agent(id, { runContext: 'brief' })));
  lost.add(USER);
  await finish(runId, 'one', `Found it.\n${REPORT}`);
  const stopped = await step(runId, 'two');
  expect(stopped).toMatchObject({ status: 'failed_retryable', agent_run_id: null });
  expect(stopped.output_inline.error).toContain('A Playbook administrator can retry it');
  expect(await metrics(runId, 'two')).toBeUndefined();
  expect(await runStatus(runId)).toBe('suspended');

  const retry = (actorUserId: string) => actions.retryPlaybookStep({ project, runId, stepRunId: stopped.id, actorUserId });
  await expect(retry(USER)).rejects.toThrow('You can no longer run Playbooks');
  await expect(retry('someone-else')).rejects.toThrow('Only the run initiator or a Playbook administrator');
  lost.add(ADMIN);
  await expect(retry(ADMIN)).rejects.toThrow('Only the run initiator or a Playbook administrator');
  lost.delete(ADMIN);
  expect(await step(runId, 'two')).toMatchObject({ status: 'failed_retryable', agent_run_id: null });

  await retry(ADMIN);
  expect(await runUsers(runId)).toEqual({ initiator: USER, acting: ADMIN });
  expect(await threadUser(runId, 'two')).toBe(ADMIN);
  // The initiator still has no access, and the next step starts for the administrator.
  await finish(runId, 'two', 'Done.');
  expect(await threadUser(runId, 'three')).toBe(ADMIN);
  await finish(runId, 'three', 'Done.');
  expect(await runStatus(runId)).toBe('completed');
  expect(await runUsers(runId)).toEqual({ initiator: USER, acting: ADMIN });
});

it('keeps the initiator when an administrator retries and the initiator still has access', async () => {
  const project = newProject();
  await addRepository(project, 'main-repo', 'main', true);
  tips.set('main-repo@main', 'unreachable');
  const { runId } = await start(project, [agent('one', { runContext: 'brief' })]);
  tips.set('main-repo@main', SHA_A);
  await actions.retryPlaybookStep({ project, runId, stepRunId: (await step(runId, 'one')).id, actorUserId: ADMIN });
  expect(await runUsers(runId)).toEqual({ initiator: USER, acting: null });
  expect(await threadUser(runId, 'one')).toBe(USER);
});

it('stops again when the administrator who took over loses access too', async () => {
  const project = newProject();
  const { runId } = await start(project, ['one', 'two', 'three'].map((id) => agent(id)));
  lost.add(USER);
  await finish(runId, 'one', 'Done.');
  await actions.retryPlaybookStep({ project, runId, stepRunId: (await step(runId, 'two')).id, actorUserId: ADMIN });
  lost.add(ADMIN);
  await finish(runId, 'two', 'Done.');
  const stopped = await step(runId, 'three');
  expect(stopped).toMatchObject({ status: 'failed_retryable', agent_run_id: null });
  // With access back, the initiator acts for themselves again.
  lost.delete(USER);
  await actions.retryPlaybookStep({ project, runId, stepRunId: stopped.id, actorUserId: USER });
  expect(await runUsers(runId)).toEqual({ initiator: USER, acting: null });
  expect(await threadUser(runId, 'three')).toBe(USER);
});

it('never shares notes between runs or projects', async () => {
  const project = newProject();
  const nodes = [agent('one', { runContext: 'brief' }), agent('two', { runContext: 'brief' })];
  const [first, second, other] = [await start(project, nodes), await start(project, nodes), await start(newProject(), nodes)];
  await finish(first.runId, 'one', `Found it.\n${REPORT}`);
  for (const { runId } of [second, other]) {
    await finish(runId, 'one', 'Nothing.');
    expect((await step(runId, 'two')).prompt).not.toContain('Keep CSV');
  }
  expect(await context.getPlaybookRunMeasurements('Another project', first.runId)).toBeNull();
});

it('measures the cost of each step, and leaves a guessed cost out', async () => {
  const project = newProject();
  const { runId } = await start(project, [agent('one', { runContext: 'brief' }), agent('two')]);
  const spend = async (cost: string, tokenSource = 'exact') => client.query(`INSERT INTO ai_usage_events
    (provider,model_id,feature,project,run_id,cost_usd,cost_source,token_source)
    VALUES ('cursor','m','chat',$1,$2,$3,$4,$5)`,
    [project, (await step(runId, 'one')).agent_run_id, cost, tokenSource === 'exact' ? 'computed' : 'estimated', tokenSource]);
  await spend('6');
  await spend('50', 'estimated');
  await finish(runId, 'one', 'Done.');
  const measured = await context.getPlaybookRunMeasurements(project, runId);
  expect(measured).toMatchObject({ hasRunContext: true, steps: [{ stepId: 'one', contextMode: 'brief', costUsd: 6, costStatus: 'unknown' }] });
});
