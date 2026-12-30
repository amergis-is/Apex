/**
 * The body and project scoping of the interactive step endpoints. The permission middleware and
 * the attachment validator are real; only the step service functions are replaced.
 */
jest.mock('../db/drizzle', () => ({ db: {} }));
jest.mock('../db', () => ({ __esModule: true, default: { end: jest.fn(), on: jest.fn() } }));

const getUserPermissions = jest.fn();
jest.mock('../services/rbacService', () => ({
  getUserPermissions: (...a: unknown[]) => getUserPermissions(...a),
}));

jest.mock('../utils/superAdmin', () => ({
  isSuperAdminRequest: () => false,
  getAppEnvironment: () => 'local',
}));

const sendInteractiveTurn = jest.fn();
const decideInteractiveProposal = jest.fn();
jest.mock('../services/playbookSteps/agentTaskChat', () => ({
  ...jest.requireActual('../services/playbookSteps/agentTaskChat'),
  sendInteractiveTurn: (...a: unknown[]) => sendInteractiveTurn(...a),
  decideInteractiveProposal: (...a: unknown[]) => decideInteractiveProposal(...a),
}));

const getPlaybookStepActivity = jest.fn();
jest.mock('../services/playbookStepActivityService', () => ({
  getPlaybookStepActivity: (...a: unknown[]) => getPlaybookStepActivity(...a),
}));

import express from 'express';
import request from 'supertest';
import playbooksRouter from '../routes/playbooks';
import { getAreaHooks } from '../services/chatHarness/areaHooks';
import { AgentTaskChatError } from '../services/playbookSteps/agentTaskChat';

const USER_OID = 'assignee-oid';
const PROJECT = 'Apex';
const STEP_URL = '/api/playbooks/runs/run-1/steps/step-run-1';
const FILE = { id: 'f1', name: 'notes.md', type: 'text/plain', size: 5, content: 'hello' };

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use((req, _res, next) => {
    (req as unknown as { user: unknown }).user = { profile: { oid: USER_OID } };
    next();
  });
  app.use('/api/playbooks', playbooksRouter);
  return app;
}

const postTurn = (body: object) => request(buildApp())
  .post(`${STEP_URL}/interactive-turn`)
  .query({ project: PROJECT })
  .send(body);

beforeEach(() => {
  jest.clearAllMocks();
  getUserPermissions.mockResolvedValue(new Set(['playbooks:view', 'playbooks:run']));
  sendInteractiveTurn.mockResolvedValue({ runId: 'turn-run-1' });
});

it('loads the harness hooks of the step chat with the router', () => {
  expect(getAreaHooks('playbook-step')?.admitSend).toEqual(expect.any(Function));
  expect(getAreaHooks('playbook-step')?.beforeRetry).toEqual(expect.any(Function));
});

it('passes the files, the model, and the project of the request to the turn', async () => {
  const res = await postTurn({ message: 'go', attachments: [FILE], model: 'picked-model' });

  expect(res.status).toBe(202);
  expect(sendInteractiveTurn).toHaveBeenCalledWith({
    project: PROJECT,
    runId: 'run-1',
    stepRunId: 'step-run-1',
    userId: USER_OID,
    message: 'go',
    attachments: [expect.objectContaining(FILE)],
    model: 'picked-model',
  });
});

it('still accepts a body with only a message', async () => {
  const res = await postTurn({ message: 'go' });

  expect(res.status).toBe(202);
  expect(sendInteractiveTurn.mock.calls[0][0]).toMatchObject({ message: 'go', attachments: [] });
  expect(sendInteractiveTurn.mock.calls[0][0]).not.toHaveProperty('model');
});

it.each([
  ['a missing message', { attachments: [FILE] }, 400],
  ['a model that is not text', { message: 'go', model: 7 }, 400],
  ['attachments that are not a list', { message: 'go', attachments: 'file' }, 400],
  ['files above the size limit', {
    message: 'go',
    attachments: [{ ...FILE, size: 5 * 1024 * 1024, content: 'x'.repeat(5 * 1024 * 1024) }],
  }, 413],
])('refuses %s before the turn starts', async (_name, body, status) => {
  const res = await postTurn(body);

  expect(res.status).toBe(status);
  expect(res.body.error).toEqual(expect.any(String));
  expect(sendInteractiveTurn).not.toHaveBeenCalled();
});

it('returns the refusal text of the step as a 400', async () => {
  const text = 'This chat cannot take files yet. Remove the files and send the message again.';
  sendInteractiveTurn.mockRejectedValue(new AgentTaskChatError(text));

  const res = await postTurn({ message: 'go', attachments: [FILE] });

  expect(res.status).toBe(400);
  expect(res.body).toEqual({ error: text });
});

it('scopes a decision to the project of the request', async () => {
  decideInteractiveProposal.mockResolvedValue({ outcome: 'already-decided' });

  await request(buildApp())
    .post(`${STEP_URL}/interactive-decision`)
    .query({ project: PROJECT })
    .send({ decision: 'approved' });

  expect(decideInteractiveProposal).toHaveBeenCalledWith(
    expect.objectContaining({ project: PROJECT, userId: USER_OID, decision: 'approved' }),
  );
});

it('passes the files and the model of a rejection, and checks them first', async () => {
  decideInteractiveProposal.mockResolvedValue({ outcome: 'recorded', stepId: 'review' });
  const decide = (body: object) => request(buildApp())
    .post(`${STEP_URL}/interactive-decision`)
    .query({ project: PROJECT })
    .send({ decision: 'rejected', feedback: 'Use this scope.', ...body });

  expect((await decide({ attachments: 'file' })).status).toBe(400);
  expect((await decide({ model: 7 })).status).toBe(400);
  expect(decideInteractiveProposal).not.toHaveBeenCalled();

  expect((await decide({ attachments: [FILE], model: 'picked-model' })).status).toBe(200);
  expect(decideInteractiveProposal).toHaveBeenCalledWith(expect.objectContaining({
    feedback: 'Use this scope.', attachments: [expect.objectContaining(FILE)], model: 'picked-model',
  }));
});

it('reads the activity for the signed-in viewer', async () => {
  getPlaybookStepActivity.mockResolvedValue({ transcript: [] });

  const res = await request(buildApp()).get(`${STEP_URL}/activity`).query({ project: PROJECT });

  expect(res.status).toBe(200);
  expect(getPlaybookStepActivity).toHaveBeenCalledWith({
    project: PROJECT, runId: 'run-1', stepRunId: 'step-run-1', viewerUserId: USER_OID,
  });
});
