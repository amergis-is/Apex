import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { PlaybookGraph } from '../../src/shared/types/playbook';
import { createPlaybookStepOutputStore } from '../../src/server/services/playbookStepOutputStore';
import { createScratchDatabase, type ScratchDatabase } from './support/scratch-db';

const prompts = new Map<string, string>();
const replies = new Map<string, string>();
const createThread = jest.fn();
let superAdmin = true;
jest.mock('../../src/server/services/chatAgentService', () => ({
  createThread: (...args: unknown[]) => createThread(...args),
  getThread: async (id: string) => ({ messages: [{ role: 'agent', text: replies.get(id) ?? '' }] }),
  hydrateThread: async () => undefined,
  ensureThreadHarnessArea: async () => undefined,
  isOutputWorkspaceReadable: () => true,
  readOutputValidationScorecard: () => null,
  readOutputValidationScorecardMd: () => null,
}));
jest.mock('../../src/server/services/admissionGovernorService', () => ({ runAdmissionCycle: jest.fn() }));
jest.mock('../../src/server/services/repoCacheService', () => ({
  ...jest.requireActual('../../src/server/services/repoCacheService'),
  readRemoteBranchTip: async () => 'd'.repeat(40),
}));
jest.mock('../../src/server/services/repoRead/pinRefs', () => ({
  pinGroundingCommit: async () => undefined, unpinGroundingCommitIfUnused: async () => undefined,
}));
jest.mock('../../src/server/utils/superAdminUser', () => ({ isSuperAdminUserId: async () => superAdmin }));
jest.mock('../../src/server/services/telemetry', () => ({ trackEvent: jest.fn(), trackAgentError: jest.fn() }));
jest.mock('../../src/server/services/skillSignalService', () => ({ emitSkillSignalLater: jest.fn() }));
jest.mock('../../src/server/services/playbookRunNotifyService', () => ({ notifyPlaybookRunChanged: async () => undefined }));

const user = 'operation-user';
const project = 'Agent operation';
const repo = 'acme/Apex';
const proposal = JSON.stringify({ title: 'Release checklist', body: 'Approved issue.' });
const headSha = 'b'.repeat(40);
const document = { path: 'spec/SPEC-a.md', markdown: '# Approved' };
const planDocument = { path: 'tasks/a.md', markdown: '# Plan' };
const specification = JSON.stringify({ files: [document] });
const implementationPlan = JSON.stringify({ files: [planDocument] });
const agent = (id: string, connectorOperation: Record<string, unknown>) => ({
  id, stepType: 'cursor-agent',
  config: { prompt: 'Read the result.', model: 'claude-sonnet-4-6', mcpProfile: 'repository-read-only', connectorOperation },
});
const writeGraph: PlaybookGraph = {
  nodes: [
    { id: 'approve', stepType: 'approval-gate', config: { subject: 'Publish?' } },
    agent('publish', { integration: 'github', operation: 'create-issue-set', parameters: { proposal } }),
    { id: 'report', stepType: 'connector', config: { integration: 'teams', operation: 'send-message',
      parameters: { body: '${steps.publish.issueUrl}' } } },
  ],
  edges: [{ from: 'approve', to: 'publish' }, { from: 'publish', to: 'report' }],
};
const readGraph = (pullRequestUrl: string): PlaybookGraph => ({
  nodes: [
    agent('review', {
      integration: 'github', operation: 'get-pull-request-review-input', readHeadCommit: true,
      parameters: { pullRequestUrl, specification, implementationPlan },
    }),
  ],
  edges: [],
});

let scratch: ScratchDatabase;
let client: pg.Client;
let pool: pg.Pool;
let advance: typeof import('../../src/server/services/playbookAdvanceService');
let runtime: typeof import('../../src/server/services/playbookEngine/runtime');
let rows: typeof import('../../src/server/services/playbookSteps/stepRuns');
let actions: typeof import('../../src/server/services/playbookRunActionService');
let events: typeof import('../../src/server/services/playbookTerminalEventService');
let definition: string;
let versions = 0;
const github = jest.fn<Promise<Response>, Parameters<typeof fetch>>();
const oldFetch = global.fetch;
const oldToken = process.env.GITHUB_TOKEN;

beforeAll(async () => {
  scratch = await createScratchDatabase('agentoperation');
  process.env.DATABASE_URL = scratch.connectionString;
  process.env.GITHUB_TOKEN = 'fake-token-no-network';
  global.fetch = github;
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  /* eslint-disable @typescript-eslint/no-require-imports -- bind the pool only after creating the disposable DB */
  pool = require('../../src/server/db').default;
  advance = require('../../src/server/services/playbookAdvanceService');
  runtime = require('../../src/server/services/playbookEngine/runtime');
  rows = require('../../src/server/services/playbookSteps/stepRuns');
  actions = require('../../src/server/services/playbookRunActionService');
  events = require('../../src/server/services/playbookTerminalEventService');
  /* eslint-enable @typescript-eslint/no-require-imports */
  await client.query('INSERT INTO app_users (oid,display_name) VALUES ($1,$1)', [user]);
  await client.query(`INSERT INTO project_skill_settings(project,skill_provider,skill_repo,skill_branch,friendly_name,is_default)
    VALUES ($1,'github',$2,'main','Target',true)`, [project, repo]);
  await client.query(`UPDATE feature_flags SET enabled=false WHERE key='ai-runs-v2-transport'`);
  definition = (await client.query(`INSERT INTO playbook_definitions(project,name,created_by)
    VALUES ($1,'Operation',$2) RETURNING id`, [project, user])).rows[0].id;
}, 600_000);

afterAll(async () => {
  global.fetch = oldFetch;
  if (oldToken === undefined) delete process.env.GITHUB_TOKEN;
  else process.env.GITHUB_TOKEN = oldToken;
  await runtime?.closeEngineStore();
  await pool?.end();
  await client?.end();
  await scratch?.drop();
});

beforeEach(() => {
  superAdmin = true;
  github.mockReset().mockRejectedValue(new Error('Unexpected HTTP request.'));
  createThread.mockReset().mockImplementation(async (_user: string, input: { freeformContext: string }) => {
    const id = randomUUID();
    prompts.set(id, input.freeformContext);
    return { id, workspaceDir: 'mock-workspace' };
  });
});

async function step(runId: string, id: string) {
  return (await client.query(`SELECT s.*, a.thread_id FROM playbook_step_runs s
    LEFT JOIN agent_runs a ON a.id=s.agent_run_id WHERE s.run_id=$1 AND s.step_id=$2`, [runId, id])).rows[0];
}

async function start(graph: PlaybookGraph) {
  versions += 1;
  const version = (await client.query(`INSERT INTO playbook_definition_versions
    (definition_id,version_number,graph,status,published_by,published_at)
    VALUES ($1,$2,$3,'published',$4,now()) RETURNING id`, [definition, versions, graph, user])).rows[0].id;
  const runId = (await client.query(`INSERT INTO playbook_runs(project,definition_version_id,initiator_user_id)
    VALUES ($1,$2,$3) RETURNING id`, [project, version, user])).rows[0].id as string;
  await advance.beginRun({ runId, project, initiatorUserId: user, definitionVersionId: version, graph });
  return runId;
}

async function decide(runId: string, decision: string) {
  await rows.resumeStepRun({ stepRunId: (await step(runId, 'approve')).id, output: { decision } });
  await advance.advanceRun(runId, 'approve');
}

async function finishAgent(runId: string, id: string, status: 'completed' | 'failed', reply = '') {
  const row = await step(runId, id);
  expect(row.status).toBe('suspended');
  replies.set(row.thread_id, reply);
  await client.query('UPDATE agent_runs SET status=$2 WHERE id=$1', [row.agent_run_id, status]);
  await events.handleTerminalAgentRunEvent({
    runId: row.agent_run_id, threadId: row.thread_id, eventId: randomUUID(), sourceInstance: 'test-worker',
    timestamp: new Date().toISOString(), sequence: 1, phase: 'completion', status,
    ...(status === 'completed'
      ? { type: 'done' as const, event: { type: 'done' as const } }
      : { type: 'error' as const, event: { type: 'error' as const, error: 'The worker stopped.' } }),
  });
}

const retry = async (runId: string, id: string) =>
  actions.retryPlaybookStep({ runId, project, stepRunId: (await step(runId, id)).id, actorUserId: user });
const posts = () => github.mock.calls.filter(([, options]) => options?.method === 'POST');

it('creates one approved issue, and takes its number from GitHub and not from the agent', async () => {
  const runId = await start(writeGraph);
  expect(github).not.toHaveBeenCalled();
  github.mockResolvedValueOnce(Response.json({ number: 41 }));
  await decide(runId, 'approved');
  // The sweep and a repeated resume find a step that is already open.
  await Promise.all([advance.advanceStalledRuns(), advance.advanceRun(runId), advance.advanceRun(runId)]);
  const open = await step(runId, 'publish');
  expect(open).toMatchObject({ status: 'suspended', resume_token: null, connector_result: { issueNumber: 41 } });
  expect(prompts.get(open.thread_id)).toContain('issues/41');
  await finishAgent(runId, 'publish', 'completed', 'I created https://github.com/acme/Apex/issues/9999.');
  expect((await step(runId, 'publish')).output_inline).toMatchObject({
    issueNumber: 41, issueUrl: `https://github.com/${repo}/issues/41`, issueLinks: expect.stringContaining('issues/41'),
  });
  expect((await step(runId, 'report')).output_inline.parameters.body).toBe(`https://github.com/${repo}/issues/41`);
  expect(posts()).toHaveLength(1);
  expect(String(posts()[0][0])).toBe(`https://api.github.com/repos/${repo}/issues`);
}, 60_000);

it('looks up the issue before another write when the first result is unknown', async () => {
  const runId = await start(writeGraph);
  let body = '';
  github.mockImplementationOnce(async (_url, options) => {
    body = JSON.parse(String(options?.body)).body;
    throw new Error('GitHub accepted the POST; response socket closed');
  });
  await decide(runId, 'approved');
  expect((await step(runId, 'publish')).status).toBe('failed_retryable');
  expect(createThread).not.toHaveBeenCalled();

  github.mockResolvedValueOnce(Response.json([{ body, number: 52 }]));
  await retry(runId, 'publish');
  expect(await step(runId, 'publish')).toMatchObject({ status: 'suspended', connector_result: { issueNumber: 52 } });
  expect(github.mock.calls.map(([, options]) => options?.method)).toEqual(['POST', 'GET']);
}, 60_000);

it.each(['the agent fails', 'the agent cannot start'])('creates no second issue on Retry after %s', async (failure) => {
  const runId = await start(writeGraph);
  github.mockResolvedValueOnce(Response.json({ number: 63 }));
  if (failure === 'the agent cannot start') createThread.mockRejectedValueOnce(new Error('Thread store is down.'));
  await decide(runId, 'approved');
  if (failure === 'the agent fails') await finishAgent(runId, 'publish', 'failed');
  expect((await step(runId, 'publish')).status).toBe('failed_retryable');

  await retry(runId, 'publish');
  expect((await step(runId, 'publish')).status).toBe('suspended');
  await finishAgent(runId, 'publish', 'completed', 'Done.');
  expect((await step(runId, 'publish')).output_inline.issueNumber).toBe(63);
  expect(posts()).toHaveLength(1);
}, 60_000);

it('writes nothing after a rejection, even when no branch stops the run', async () => {
  const runId = await start(writeGraph);
  await decide(runId, 'rejected');
  expect((await step(runId, 'publish')).status).toMatch(/^failed/);
  expect(github).not.toHaveBeenCalled();
  expect(createThread).not.toHaveBeenCalled();
}, 60_000);

it('writes nothing when the person lost access while the run waited for approval', async () => {
  const runId = await start(writeGraph);
  superAdmin = false; // The account has no role in this project.
  await decide(runId, 'approved');
  const parked = await step(runId, 'publish');
  expect(parked.status).toBe('failed_retryable');
  expect(parked.output_inline.error).toMatch(/missing playbooks:run/);
  expect(github).not.toHaveBeenCalled();
}, 60_000);

it('refuses to publish a write without an approval gate before it', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- loads the pool, so only after the database exists
  const guard = require('../../src/server/services/playbookGuardService') as typeof import('../../src/server/services/playbookGuardService');
  expect(() => guard.assertGraphWithinGuards(writeGraph)).not.toThrow();
  expect(guard.findUngatedLeavesApexSteps({ nodes: [writeGraph.nodes[1]], edges: [] })).toEqual(['publish']);
});

const prUrl = `https://github.com/${repo}/pull/7`;
function mockPullRequest(markdown: string, diff: string) {
  github
    .mockResolvedValueOnce(Response.json({
      number: 7, state: 'open', html_url: prUrl, 
      body: [document, planDocument].map(({ path }) => `[Document](https://github.com/${repo}/blob/${headSha}/${path})`).join('\n'),
      head: { sha: headSha, ref: 'work', repo: { full_name: repo } }, base: { sha: 'a'.repeat(40) },
    }))
    .mockResolvedValueOnce(Response.json({ type: 'file', encoding: 'base64', content: Buffer.from(markdown).toString('base64') }))
    .mockResolvedValueOnce(Response.json({ type: 'file', encoding: 'base64', content: Buffer.from(planDocument.markdown).toString('base64') }))
    .mockResolvedValueOnce(new Response(diff))
    .mockResolvedValueOnce(Response.json({ total_count: 0, check_runs: [] }));
}

it('gives the agent the evidence and the commit, and says when the evidence was cut', async () => {
  const diff = Array.from({ length: 4_000 }, (_, i) =>
    `diff --git a/src/generated/file-${i}.ts b/src/generated/file-${i}.ts\n--- a/src/generated/file-${i}.ts\n+++ b/src/generated/file-${i}.ts\n@@ -1 +1 @@\n-a\n+b`).join('\n');
  mockPullRequest(document.markdown, diff);
  const runId = await start(readGraph(prUrl));
  const row = await step(runId, 'review');
  expect(row).toMatchObject({ status: 'suspended', connector_result: { headSha } });
  expect(JSON.parse(row.connector_result.result)).toMatchObject({ headSha, diffStatus: 'truncated' });
  expect(prompts.get(row.thread_id)).toContain(row.connector_result.result);
  await finishAgent(runId, 'review', 'completed', 'Reviewed. The evidence is complete.');
  // An output this large is stored outside the row. Later steps read it from there.
  const stored = await createPlaybookStepOutputStore().load((await step(runId, 'review')).output_blob_ref);
  expect(stored.output).toMatchObject({ headSha, result: row.connector_result.result });
}, 60_000);

it.each([
  ['a changed document', prUrl, '# Changed by the build agent', /does not contain the approved content/],
  ['a pull request in another repository', 'https://github.com/other/place/pull/7', document.markdown, /repositor/i],
])('starts no review for %s', async (_name, url, markdown, message) => {
  mockPullRequest(markdown, 'diff --git a/a b/a');
  const runId = await start(readGraph(url));
  const row = await step(runId, 'review');
  expect(row.status).toBe('failed_retryable');
  expect(row.output_inline.error).toMatch(message);
  expect(createThread).not.toHaveBeenCalled();
}, 60_000);
