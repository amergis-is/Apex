/**
 * A step that stops on a setup problem must be retryable, and the run must continue after it.
 *
 * Uses the real engine, database, retry service and cloud agent queue. Only the calls that leave
 * the machine (Cursor, GitHub) and the feature flag store are replaced.
 */
const launch = jest.fn();
const observe = jest.fn();
const flag = jest.fn();
jest.mock('../../src/server/services/cursorCloudAgentClient', () => ({
  launchCloudAgent: (...args: unknown[]) => launch(...args),
  getCloudAgentRun: (...args: unknown[]) => observe(...args),
}));
jest.mock('../../src/server/services/featureFlagService', () => ({
  isFeatureEnabled: (...args: unknown[]) => flag(...args),
}));
jest.mock('../../src/server/services/skillCatalogGitHub', () => ({ getPullRequestStatus: async () => 'open' }));
jest.mock('../../src/server/services/cloudAgentUsageService', () => ({ recordCloudAgentUsage: async () => undefined }));
jest.mock('../../src/server/services/telemetry', () => ({ trackEvent: jest.fn() }));
jest.mock('../../src/server/services/skillSignalService', () => ({ emitSkillSignalLater: jest.fn() }));

import pg from 'pg';
import { getSuperAdminEmails } from '../../src/server/utils/superAdmin';
import { createScratchDatabase, type ScratchDatabase } from './support/scratch-db';

const PROJECT = 'Apex';
const USER = 'recovery-initiator';
const PR_URL = 'https://github.com/acme/Apex/pull/42';

let scratch: ScratchDatabase;
let client: pg.Client;
let pool: pg.Pool;
let settingsId: string;
let runs: typeof import('../../src/server/services/playbookRunService');
let advance: typeof import('../../src/server/services/playbookAdvanceService');
let approvals: typeof import('../../src/server/services/playbookSteps/approvalGateAdapter');
let actions: typeof import('../../src/server/services/playbookRunActionService');
let events: typeof import('../../src/server/services/playbookTerminalEventService');
let projection: typeof import('../../src/server/services/playbookRunProjectionService');
let cloud: typeof import('../../src/server/services/cloudAgentService');

const cloudFlag = (enabled: boolean) =>
  flag.mockImplementation(async (key: string) => key === 'my-work-cloud-agent' && enabled);

beforeAll(async () => {
  scratch = await createScratchDatabase('playbookrecovery');
  process.env.DATABASE_URL = scratch.connectionString;
  /* eslint-disable @typescript-eslint/no-require-imports -- bind the pool to the scratch database */
  runs = require('../../src/server/services/playbookRunService');
  advance = require('../../src/server/services/playbookAdvanceService');
  approvals = require('../../src/server/services/playbookSteps/approvalGateAdapter');
  actions = require('../../src/server/services/playbookRunActionService');
  events = require('../../src/server/services/playbookTerminalEventService');
  projection = require('../../src/server/services/playbookRunProjectionService');
  cloud = require('../../src/server/services/cloudAgentService');
  pool = require('../../src/server/db').default;
  /* eslint-enable @typescript-eslint/no-require-imports */
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  await client.query('INSERT INTO app_users (oid, display_name, email) VALUES ($1, $1, $2)', [USER, getSuperAdminEmails()[0]]);
  await client.query('UPDATE project_skill_settings SET is_default=false WHERE project=$1', [PROJECT]);
  settingsId = (await client.query(`INSERT INTO project_skill_settings
    (project, skill_provider, skill_repo, skill_branch, friendly_name, is_default)
    VALUES ($1,'github','acme/Apex','main','Recovery target',true) RETURNING id`, [PROJECT])).rows[0].id;
  await client.query(`INSERT INTO project_cloud_agent_delivery(settings_id, target_branch, required_reviewers)
    VALUES ($1,'main','[]')`, [settingsId]);
}, 600_000);

afterAll(async () => {
  await client?.end();
  await require('../../src/server/services/playbookEngine/runtime').closeEngineStore();
  await pool?.end();
  await scratch?.drop();
});

beforeEach(() => {
  launch.mockReset().mockResolvedValue({ cloudAgentId: 'sdk-agent', cursorRunId: 'sdk-turn', jobName: 'cursor-sdk' });
  observe.mockReset();
  cloudFlag(true);
});

/** approve -> deliver (cloud agent) -> announce, with no names from any shipped template. */
async function publish(config: Record<string, unknown> = {}): Promise<{ definitionId: string; versionId: string }> {
  const definitionId = (await client.query(
    'INSERT INTO playbook_definitions(project,name,created_by) VALUES ($1,$2,$3) RETURNING id',
    [PROJECT, `recovery-${Math.random()}`, USER],
  )).rows[0].id;
  const graph = {
    nodes: [
      { id: 'ask', stepType: 'approval-gate', config: {} },
      { id: 'ship', stepType: 'cloud-agent', config: { source: 'github-issue', issueNumber: 7, prompt: 'Do the work.', ...config } },
      { id: 'tell', stepType: 'notify', config: { title: 'Shipped' } },
    ],
    edges: [{ from: 'ask', to: 'ship' }, { from: 'ship', to: 'tell' }],
  };
  const versionId = (await client.query(`INSERT INTO playbook_definition_versions
    (definition_id,version_number,graph,status,published_by,published_at)
    VALUES ($1,1,$2,'published',$3,now()) RETURNING id`, [definitionId, JSON.stringify(graph), USER])).rows[0].id;
  return { definitionId, versionId };
}

async function stepRow(runId: string, stepId: string) {
  return (await client.query('SELECT * FROM playbook_step_runs WHERE run_id=$1 AND step_id=$2', [runId, stepId])).rows[0];
}

async function runRow(runId: string) {
  return (await client.query('SELECT * FROM playbook_runs WHERE id=$1', [runId])).rows[0];
}

const sessionCount = async () => (await client.query('SELECT id FROM dev_sessions WHERE author_id=$1', [USER])).rowCount ?? 0;

/** Starts a run, approves the gate and lets the engine reach the cloud agent step. */
async function runToShip(definitionId: string, beforeShip: () => Promise<void> | void): Promise<string> {
  const { runId } = await runs.startRun({ project: PROJECT, definitionId, initiatorUserId: USER });
  await beforeShip();
  await approvals.submitApprovalDecision({
    stepRunId: (await stepRow(runId, 'ask')).id, deciderUserId: USER, decision: 'approved', runId,
  });
  await advance.advanceRun(runId, 'ask');
  return runId;
}

async function finishAgent(agentRunId: string, runId: string): Promise<void> {
  // The step starts the queue in the background, so wait until the launch is saved.
  for (let attempt = 0; attempt < 100; attempt += 1) {
    await cloud.pumpCloudAgentQueue();
    const { rows } = await client.query('SELECT dispatch_message_id FROM agent_runs WHERE id=$1', [agentRunId]);
    if (rows[0]?.dispatch_message_id) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  observe.mockResolvedValue({ status: 'finished', branchName: 'cursor/work', prUrl: PR_URL });
  await cloud.reconcileRunningCloudAgentRuns();
  await events.handleTerminalAgentRunEvent({
    runId: agentRunId, threadId: runId, type: 'done', status: 'completed', timestamp: new Date().toISOString(),
  } as never);
}

it('parks on a setup error, then one Retry starts one cloud agent and the run completes', async () => {
  const { definitionId } = await publish();
  const sessionsBefore = await sessionCount();
  const runId = await runToShip(definitionId, () => cloudFlag(false));

  const parked = await stepRow(runId, 'ship');
  expect(parked).toMatchObject({
    status: 'failed_retryable',
    output_inline: { error: 'Cloud Development is not enabled for this project.' },
  });
  expect((await runRow(runId)).status).toBe('suspended');
  // The run page shows Retry for the current step only.
  expect(await projection.getRun(PROJECT, runId)).toMatchObject({ status: 'suspended', currentStepId: 'ship' });
  expect(await sessionCount()).toBe(sessionsBefore);

  const retry = () => actions.retryPlaybookStep({ project: PROJECT, runId, stepRunId: parked.id, actorUserId: USER });

  // Not corrected yet: the retry reports the reason and the step stays retryable.
  await expect(retry()).rejects.toThrow('Cloud Development is not enabled for this project.');
  expect((await stepRow(runId, 'ship')).status).toBe('failed_retryable');
  expect(await sessionCount()).toBe(sessionsBefore);

  cloudFlag(true);
  const attempts = await Promise.allSettled([retry(), retry(), retry()]);
  expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
  expect(await sessionCount()).toBe(sessionsBefore + 1);
  const waiting = await stepRow(runId, 'ship');
  expect(waiting).toMatchObject({ status: 'suspended', agent_run_id: expect.any(String) });

  await finishAgent(waiting.agent_run_id, runId);
  expect(launch).toHaveBeenCalledTimes(1);
  expect(await stepRow(runId, 'ship')).toMatchObject({ status: 'completed', output_inline: { pullRequestUrl: PR_URL } });
  expect((await stepRow(runId, 'tell')).status).toBe('completed');
  expect(await runRow(runId)).toMatchObject({ status: 'completed', failure_reason: null });
});

it('fails the run and stores the reason when no correction can help this run', async () => {
  const { definitionId } = await publish({ issueUrl: 'https://github.com/acme/Apex/issues/8' });
  const runId = await runToShip(definitionId, () => undefined);
  expect((await stepRow(runId, 'ship')).status).toBe('failed');
  expect(await runRow(runId)).toMatchObject({
    status: 'failed', failure_reason: expect.stringContaining('does not match'),
  });
  expect(await projection.getRun(PROJECT, runId)).toMatchObject({
    failureReason: expect.stringContaining('does not match'),
  });
});

it('cannot continue a run whose engine record failed, even when its Apex rows are repaired', async () => {
  const { definitionId, versionId } = await publish({ issueUrl: 'https://github.com/acme/Apex/issues/8' });
  const runId = await runToShip(definitionId, () => undefined);
  const step = await stepRow(runId, 'ship');
  // The same row changes as migration 20261230211116, plus a corrected step so the retry starts.
  await client.query(`UPDATE playbook_step_runs SET status='failed_retryable' WHERE id=$1`, [step.id]);
  await client.query(`UPDATE playbook_runs SET status='suspended', completed_at=NULL WHERE id=$1`, [runId]);
  await client.query(`UPDATE playbook_definition_versions SET graph = graph #- '{nodes,1,config,issueUrl}' WHERE id=$1`, [versionId]);

  await actions.retryPlaybookStep({ project: PROJECT, runId, stepRunId: step.id, actorUserId: USER });
  await finishAgent((await stepRow(runId, 'ship')).agent_run_id, runId);

  expect((await stepRow(runId, 'ship')).status).toBe('completed');
  expect(await stepRow(runId, 'tell')).toBeUndefined();
  expect(await runRow(runId)).toMatchObject({
    status: 'failed', failure_reason: expect.stringContaining('not suspended'),
  });
});

it('refuses to start, and writes no run, when a later step needs setup', async () => {
  const { definitionId, versionId } = await publish();
  const started = async () => (await client.query('SELECT id FROM playbook_runs WHERE definition_version_id=$1', [versionId])).rowCount;
  cloudFlag(false);
  await expect(runs.startRun({ project: PROJECT, definitionId, initiatorUserId: USER }))
    .rejects.toMatchObject({ name: 'PlaybookSetupRequiredError', gaps: [{ stepId: 'ship', message: expect.stringContaining('Cloud Development') }] });
  cloudFlag(true);
  await client.query('UPDATE project_cloud_agent_delivery SET target_branch=NULL WHERE settings_id=$1', [settingsId]);
  try {
    await expect(runs.startRun({ project: PROJECT, definitionId, initiatorUserId: USER })).rejects.toThrow(/merge branch/);
  } finally {
    await client.query(`UPDATE project_cloud_agent_delivery SET target_branch='main' WHERE settings_id=$1`, [settingsId]);
  }
  expect(await started()).toBe(0);
});
