/**
 * The run initiator approves a proposal in the chat, and the approval gate after it does not ask the
 * same person again. Uses the real engine and database. No agent runs.
 */
jest.mock('../../src/server/services/featureFlagService', () => ({ isFeatureEnabled: async () => false }));
jest.mock('../../src/server/services/telemetry', () => ({ trackEvent: jest.fn() }));
jest.mock('../../src/server/services/skillSignalService', () => ({ emitSkillSignal: jest.fn(), emitSkillSignalLater: jest.fn() }));
jest.mock('../../src/server/services/chatAgentService', () => ({
  createThread: async () => ({ id: '00000000-0000-4000-8000-000000000001', messages: [] }),
  getThread: async () => ({ messages: [] }),
  ensureThreadHarnessArea: async () => undefined,
  prepareBackgroundWorkflowTurn: async () => { throw new Error('No agent in this test.'); },
}));

import pg from 'pg';
import { getSuperAdminEmails } from '../../src/server/utils/superAdmin';
import { createScratchDatabase, type ScratchDatabase } from './support/scratch-db';

const PROJECT = 'Apex';
const USER = 'review-initiator';
const PROPOSAL = JSON.stringify({ title: 'Export releases', body: 'Export only matching releases.', children: [] });

let scratch: ScratchDatabase;
let client: pg.Client;
let pool: pg.Pool;
let runs: typeof import('../../src/server/services/playbookRunService');
let advance: typeof import('../../src/server/services/playbookAdvanceService');
let chat: typeof import('../../src/server/services/playbookSteps/agentTaskChat');
let approvals: typeof import('../../src/server/services/playbookSteps/approvalGateAdapter');

beforeAll(async () => {
  scratch = await createScratchDatabase('playbookreview');
  process.env.DATABASE_URL = scratch.connectionString;
  /* eslint-disable @typescript-eslint/no-require-imports -- bind the pool to the scratch database */
  runs = require('../../src/server/services/playbookRunService');
  advance = require('../../src/server/services/playbookAdvanceService');
  chat = require('../../src/server/services/playbookSteps/agentTaskChat');
  approvals = require('../../src/server/services/playbookSteps/approvalGateAdapter');
  pool = require('../../src/server/db').default;
  /* eslint-enable @typescript-eslint/no-require-imports */
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  await client.query('INSERT INTO app_users (oid, display_name, email) VALUES ($1, $1, $2)', [USER, getSuperAdminEmails()[0]]);
}, 600_000);

afterAll(async () => {
  await client?.end();
  await require('../../src/server/services/playbookEngine/runtime').closeEngineStore();
  await pool?.end();
  await scratch?.drop();
});

const stepRow = async (runId: string, stepId: string) =>
  (await client.query('SELECT * FROM playbook_step_runs WHERE run_id=$1 AND step_id=$2', [runId, stepId])).rows[0];

/** Runs `draft` (chat) -> `check` (gate) -> `tell` (notify) up to the approval in the chat. */
async function approveInChat(gateConfig: Record<string, unknown>): Promise<string> {
  const definitionId = (await client.query(
    'INSERT INTO playbook_definitions(project,name,created_by) VALUES ($1,$2,$3) RETURNING id',
    [PROJECT, `review-${Math.random()}`, USER],
  )).rows[0].id;
  const graph = {
    nodes: [
      { id: 'draft', stepType: 'interactive-agent', config: { prompt: 'Ask what to build.', mcpProfile: 'repository-read-only', reviewByInitiator: true, proposalKind: 'github-issues@1' } },
      { id: 'check', stepType: 'approval-gate', config: gateConfig },
      { id: 'tell', stepType: 'notify', config: { title: 'Filed', body: 'Got ${steps.draft.output} note:${steps.check.note}' } },
    ],
    edges: [{ from: 'draft', to: 'check' }, { from: 'check', to: 'tell' }],
  };
  await client.query(`INSERT INTO playbook_definition_versions(definition_id,version_number,graph,status,published_by,published_at)
    VALUES ($1,1,$2,'published',$3,now())`, [definitionId, JSON.stringify(graph), USER]);
  const { runId } = await runs.startRun({ project: PROJECT, definitionId, initiatorUserId: USER });
  const open = await stepRow(runId, 'draft');
  expect(open.status).toBe('suspended');
  // A finished turn with a valid proposal leaves the chat open for the initiator.
  const { draftAfterTurn } = await import('../../src/server/services/playbookSteps/interactiveProposal');
  const draft = draftAfterTurn({
    draft: open.output_inline,
    reply: { text: `Two issues.\n\`\`\`json\n${PROPOSAL}\n\`\`\`\nREADY FOR APPROVAL` },
  });
  expect(draft).toMatchObject({ proposalOk: true, proposalReportMd: expect.stringContaining('Export releases') });
  await client.query('UPDATE playbook_step_runs SET output_inline=$1, agent_run_id=NULL WHERE id=$2', [JSON.stringify(draft), open.id]);

  await chat.decideInteractiveProposal({ runId, stepRunId: open.id, userId: USER, decision: 'approved' });
  await advance.advanceRun(runId, 'draft');
  // The next step gets the exact JSON, not the agent's message.
  expect((await stepRow(runId, 'draft')).output_inline).toMatchObject({ output: PROPOSAL, approvedBy: USER });
  return runId;
}

it('takes the approval from the chat, so the initiator approves once', async () => {
  const runId = await approveInChat({ acceptInitiatorReview: true });
  expect(await stepRow(runId, 'check')).toMatchObject({
    status: 'completed', output_inline: { decision: 'approved', decidedBy: USER, acceptedReviewOf: 'draft' },
  });
  expect((await stepRow(runId, 'tell')).input_inline.body).toBe(`Got ${PROPOSAL} note:`);
  expect((await client.query('SELECT status FROM playbook_runs WHERE id=$1', [runId])).rows[0].status).toBe('completed');
});

it('still asks at a gate that does not name the option', async () => {
  const runId = await approveInChat({});
  const gate = await stepRow(runId, 'check');
  expect(gate.status).toBe('suspended');
  expect(await stepRow(runId, 'tell')).toBeUndefined();
  await approvals.submitApprovalDecision({ stepRunId: gate.id, deciderUserId: USER, decision: 'approved', runId });
});
