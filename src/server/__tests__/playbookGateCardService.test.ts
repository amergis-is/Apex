/**
 * Part 4 item #4: a decision from a Teams card goes through the same recorders as the run console.
 * Every dependency is mocked. The tests check which recorder runs, the permission check, and the
 * reply that goes back to the approver.
 */
const SECRET = 'card-service-secret-0123456789';
const NOW = Date.parse('2026-12-09T12:00:00.000Z');

const mockIsProductionGateStepRun = jest.fn();
const mockDecideGate = jest.fn();
const mockSubmitApprovalDecision = jest.fn();
const mockAdvanceRun = jest.fn();
const mockGetUserPermissions = jest.fn();

jest.mock('../services/playbookGateService', () => ({
  isProductionGateStepRun: (...args: unknown[]) => mockIsProductionGateStepRun(...args),
  decideGate: (...args: unknown[]) => mockDecideGate(...args),
}));
jest.mock('../services/playbookSteps/approvalGateAdapter', () => {
  class ApprovalNotPermittedError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'ApprovalNotPermittedError';
    }
  }
  return {
    ApprovalNotPermittedError,
    submitApprovalDecision: (...args: unknown[]) => mockSubmitApprovalDecision(...args),
  };
});
jest.mock('../services/playbookAdvanceService', () => ({
  advanceRun: (...args: unknown[]) => mockAdvanceRun(...args),
}));
jest.mock('../services/rbacService', () => ({
  getUserPermissions: (...args: unknown[]) => mockGetUserPermissions(...args),
}));

import { buildGateCardTokens } from '../services/playbookGateCardToken';
import {
  decideGateFromCard,
  handleGateCardSubmit,
} from '../services/playbookGateCardService';
import { ApprovalNotPermittedError } from '../services/playbookSteps/approvalGateAdapter';

const ORIGINAL_SECRET = process.env.PLAYBOOK_CARD_SIGNING_SECRET;
const GATE = { project: 'Apex', runId: 'run-1', stepRunId: 'step-run-1' };

function tokens() {
  return buildGateCardTokens({ ...GATE, now: NOW })!;
}

beforeEach(() => {
  jest.clearAllMocks();
  process.env.PLAYBOOK_CARD_SIGNING_SECRET = SECRET;
  mockIsProductionGateStepRun.mockResolvedValue(false);
  mockGetUserPermissions.mockResolvedValue(new Set(['playbooks:run']));
  mockSubmitApprovalDecision.mockResolvedValue({ outcome: 'recorded', decision: 'approved', stepId: 'sign-off' });
  mockDecideGate.mockResolvedValue({ outcome: 'recorded', advanced: true, stepId: 'sign-off' });
  mockAdvanceRun.mockResolvedValue({ kind: 'advanced' });
});

afterAll(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.PLAYBOOK_CARD_SIGNING_SECRET;
  else process.env.PLAYBOOK_CARD_SIGNING_SECRET = ORIGINAL_SECRET;
});

describe('decideGateFromCard', () => {
  it('records the decision the token names through the legacy recorder, then advances the run', async () => {
    const result = await decideGateFromCard({ token: tokens().approved, userId: 'approver-1', now: NOW });

    expect(mockSubmitApprovalDecision).toHaveBeenCalledWith({
      stepRunId: 'step-run-1',
      runId: 'run-1',
      deciderUserId: 'approver-1',
      decision: 'approved',
    });
    expect(mockAdvanceRun).toHaveBeenCalledWith('run-1', 'sign-off');
    expect(result).toEqual({ decision: 'approved', outcome: 'recorded' });
  });

  it('uses the production recorder for a pooled gate, and passes the note as the comment', async () => {
    mockIsProductionGateStepRun.mockResolvedValue(true);

    await decideGateFromCard({
      token: tokens().rejected,
      userId: 'approver-2',
      comment: 'Not yet',
      now: NOW,
    });

    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
    expect(mockDecideGate).toHaveBeenCalledWith({
      project: 'Apex',
      runId: 'run-1',
      stepRunId: 'step-run-1',
      userId: 'approver-2',
      decision: 'rejected',
      comment: 'Not yet',
    });
    expect(mockAdvanceRun).toHaveBeenCalledWith('run-1', 'sign-off');
  });

  it('refuses a legacy gate when the approver lacks playbooks:run, and records nothing', async () => {
    mockGetUserPermissions.mockResolvedValue(new Set(['playbooks:view']));

    await expect(
      decideGateFromCard({ token: tokens().approved, userId: 'viewer-1', now: NOW }),
    ).rejects.toBeInstanceOf(ApprovalNotPermittedError);
    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
    expect(mockAdvanceRun).not.toHaveBeenCalled();
  });

  it('does not advance the run when the decision was already recorded', async () => {
    mockSubmitApprovalDecision.mockResolvedValue({ outcome: 'already-decided' });

    const result = await decideGateFromCard({ token: tokens().approved, userId: 'approver-1', now: NOW });

    expect(result.outcome).toBe('already-decided');
    expect(mockAdvanceRun).not.toHaveBeenCalled();
  });

  it('records nothing for a forged token', async () => {
    await expect(
      decideGateFromCard({ token: 'forged.token', userId: 'approver-1', now: NOW }),
    ).rejects.toThrow(/not valid/);
    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
  });
});

describe('handleGateCardSubmit', () => {
  function fakeContext() {
    return {
      sendActivity: jest.fn().mockResolvedValue(undefined),
      updateActivity: jest.fn().mockResolvedValue(undefined),
    };
  }

  it('replaces the card with the outcome text, so the buttons cannot be pressed twice', async () => {
    const context = fakeContext();

    await handleGateCardSubmit(context as never, {
      userId: 'approver-1',
      value: { verb: 'playbook_gate_decide', token: tokens().approved, decisionNote: '  ship it  ' },
      replyToId: 'card-message-1',
      displayName: 'Dana',
    });

    expect(mockSubmitApprovalDecision).toHaveBeenCalledWith(expect.objectContaining({ note: 'ship it' }));
    expect(context.updateActivity).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'card-message-1',
        attachments: [],
        text: expect.stringMatching(/^Approved by Dana/),
      }),
    );
    expect(context.sendActivity).not.toHaveBeenCalled();
  });

  it('tells the approver why a press was refused, without changing the card', async () => {
    mockGetUserPermissions.mockResolvedValue(new Set());
    const context = fakeContext();

    await handleGateCardSubmit(context as never, {
      userId: 'viewer-1',
      value: { verb: 'playbook_gate_decide', token: tokens().approved },
      replyToId: 'card-message-1',
    });

    expect(context.sendActivity).toHaveBeenCalledWith(expect.stringMatching(/playbooks:run/));
    expect(context.updateActivity).not.toHaveBeenCalled();
  });

  it('asks the user to use the run console when the Teams identity is missing', async () => {
    const context = fakeContext();

    await handleGateCardSubmit(context as never, {
      userId: null,
      value: { verb: 'playbook_gate_decide', token: tokens().approved },
    });

    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
    expect(context.sendActivity).toHaveBeenCalledWith(expect.stringMatching(/run console/));
  });
});
