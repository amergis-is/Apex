/**
 * The notes and pinned commits that agent steps of one Playbook run share, and the cost warning.
 * Uses the real engine and database. No agent runs: the test supplies each reply and its events.
 */
const flags = new Map<string, boolean>();
const threads = new Map<string, Array<{ id: string; role: string; text: string; ts: string }>>();
const tips = new Map<string, string>();
const notify = jest.fn(async (..._args: unknown[]) => ({ id: 'notice' }));
const lost = new Set<string>();
jest.mock('../../src/server/services/featureFlagService', () => ({
  isFeatureEnabled: async (key: string) => flags.get(key) ?? false,
  isFlagEnabledForWholeProject: async () => false,
}));
jest.mock('../../src/server/services/telemetry', () => ({ trackEvent: jest.fn(), trackAgentError: jest.fn() }));
jest.mock('../../src/server/services/admissionGovernorService', () => ({ runAdmissionCycle: jest.fn() }));
jest.mock('../../src/server/services/notificationService', () => ({ createNotification: (...args: unknown[]) => notify(...args) }));
jest.mock('../../src/server/services/skillSignalService', () => ({ emitSkillSignal: jest.fn(), emitSkillSignalLater: jest.fn() }));
jest.mock('../../src/server/services/rbacService', () => ({
  ...jest.requireActual('../../src/server/services/rbacService'),
  getUserPermissions: async (userId: string) => new Set(lost.has(userId) ? [] : ['playbooks:run', 'playbooks:view', 'playbooks:author', 'chat:use']),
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
  createThread: async () => {
    const id = require('node:crypto').randomUUID();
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
let warning: typeof import('../../src/server/services/playbookRunCostWarningService');

beforeAll(async () => {
  scratch = await createScratchDatabase('playbookcontext');
  process.env.DATABASE_URL = scratch.connectionString;
  /* eslint-disable @typescript-eslint/no-require-imports -- bind the pool to the scratch database */
  runs = require('../../src/server/services/playbookRunService');
  events = require('../../src/server/services/playbookTerminalEventService');
  chat = require('../../src/server/services/playbookSteps/agentTaskChat');
  actions = require('../../src/server/services/playbookRunActionService');
  context = require('../../src/server/services/playbookRunContextService');
  warning = require('../../src/server/services/playbookRunCostWarningService');
  pool = require('../../src/server/db').default;
  /* eslint-enable @typescript-eslint/no-require-imports */
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  await client.query('INSERT INTO app_users (oid, display_name, email) VALUES ($1, $1, $2)', [USER, 'context@example.com']);
}, 600_000);

afterAll(async () => {
  await client?.end();
  await require('../../src/server/services/playbookEngine/runtime').closeEngineStore();
  await pool?.end();
  await scratch?.drop();
});

beforeEach(() => {
  flags.clear();
  flags.set('playbook-run-context', true);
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

it('does nothing when the flag is off, and still measures the step', async () => {
  flags.set('playbook-run-context', false);
  const project = newProject();
  await addRepository(project, 'main-repo', 'main', true);
  const { runId } = await start(project, [agent('one', { runContext: 'brief' }), agent('two', { runContext: 'brief' })]);
  expect(await contextRow(runId)).toBeUndefined();
  expect((await step(runId, 'one')).prompt).toBe('Do one.');
  await finish(runId, 'one', 'Found it.', ['src/a.ts']);
  expect((await step(runId, 'two')).prompt).toBe('Do two.');
  expect(await metrics(runId, 'one')).toMatchObject({ context_mode: null, context_chars: 0, files_read: ['src/a.ts'], agent_ms: '90000' });
});

it('leaves a version without Brief or Fresh as it was when the flag is on', async () => {
  const project = newProject();
  await addRepository(project, 'main-repo', 'main', true);
  const { runId } = await start(project, [agent('one'), agent('two')]);
  expect(await contextRow(runId)).toMatchObject({ repository_pins: { 'ado:main-repo': { sha: SHA_A } } });
  expect((await step(runId, 'one')).prompt).toBe('Do one.');
  await finish(runId, 'one', 'Found it.');
  expect((await step(runId, 'two')).prompt).toBe('Do two.');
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

it('gives no notes to an agent after the initiator loses access', async () => {
  const { runId } = await start(newProject(), [agent('one', { runContext: 'brief' }), agent('two', { runContext: 'brief' })]);
  lost.add(USER);
  await finish(runId, 'one', `Found it.\n${REPORT}`);
  expect((await step(runId, 'two')).agent_run_id).toBeNull();
  expect(await metrics(runId, 'two')).toBeUndefined();
  expect(await runStatus(runId)).toBe('failed');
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

it('warns once about the cost and lets the run continue', async () => {
  const project = newProject();
  const { runId, definitionId } = await start(project, [agent('one', { runContext: 'brief' }), agent('two')]);
  const spend = async (cost: string, tokenSource = 'exact') => client.query(`INSERT INTO ai_usage_events
    (provider,model_id,feature,project,run_id,cost_usd,cost_source,token_source)
    VALUES ('cursor','m','chat',$1,$2,$3,$4,$5)`,
    [project, (await step(runId, 'one')).agent_run_id, cost, tokenSource === 'exact' ? 'computed' : 'estimated', tokenSource]);
  await spend('4');
  await spend('50', 'estimated');
  expect(await warning.warnCostlyRuns(new Date())).toBe(0);

  await expect(warning.setPlaybookCostWarning({ project: 'Another project', definitionId, costWarningUsd: 5 })).rejects.toMatchObject({ status: 404 });
  await expect(warning.setPlaybookCostWarning({ project, definitionId, costWarningUsd: -1 })).rejects.toMatchObject({ status: 400 });
  expect(await warning.setPlaybookCostWarning({ project, definitionId, costWarningUsd: 5 })).toEqual({ costWarningUsd: 5 });
  // A guessed cost does not count.
  expect(await warning.warnCostlyRuns(new Date())).toBe(0);
  await spend('2');
  expect(await warning.warnCostlyRuns(new Date())).toBe(1);
  expect(await warning.warnCostlyRuns(new Date())).toBe(0);
  expect(notify.mock.calls.filter(([, notice]) => String((notice as { title: string }).title).startsWith('Playbook run cost'))).toHaveLength(1);

  await finish(runId, 'one', 'Done.');
  expect((await step(runId, 'two')).status).toBe('suspended');
  const measured = await context.getPlaybookRunMeasurements(project, runId);
  expect(measured).toMatchObject({ runContextEnabled: true, steps: [{ stepId: 'one', contextMode: 'brief', costUsd: 6, costStatus: 'unknown' }] });
});
