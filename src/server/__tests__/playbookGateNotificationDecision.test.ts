/**
 * Part 4 item #4, bell path: a decision from the in-app notification row.
 *
 * The database and the gate services are mocked. The tests check that only the owner's approval
 * rows reach a recorder, that the permission check still runs, and that the row is marked read.
 */
const mockSelect = jest.fn();
const mockUpdate = jest.fn();
const mockUpdateWhere = jest.fn();
const mockIsProductionGateStepRun = jest.fn();
const mockDecideGate = jest.fn();
const mockSubmitApprovalDecision = jest.fn();
const mockAdvanceRun = jest.fn();
const mockGetUserPermissions = jest.fn();

jest.mock('drizzle-orm', () => ({
  and: (...parts: unknown[]) => ({ and: parts }),
  eq: (left: unknown, right: unknown) => ({ eq: [left, right] }),
}));
jest.mock('../db/drizzle', () => ({
  db: {
    select: (...args: unknown[]) => mockSelect(...args),
    update: (...args: unknown[]) => mockUpdate(...args),
  },
}));
jest.mock('../db/schema', () => ({
  notifications: { id: 'notifications.id', userId: 'notifications.userId', dedupeKey: 'notifications.dedupeKey', read: 'notifications.read' },
  playbookRuns: { id: 'playbookRuns.id', project: 'playbookRuns.project' },
  playbookStepRuns: { id: 'playbookStepRuns.id', runId: 'playbookStepRuns.runId' },
}));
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

import {
  decideGateFromNotification,
  gateStepRunIdFromDedupeKey,
  GateNotificationError,
} from '../services/playbookGateCardService';
import { ApprovalNotPermittedError } from '../services/playbookSteps/approvalGateAdapter';

const STEP_RUN_ID = '6f1c2a3e-1111-4222-8333-444455556666';
const NOTIFICATION_ID = '9a8b7c6d-aaaa-4bbb-8ccc-ddddeeeeffff';
const USER = 'approver-1';

/** A query chain that resolves to `rows` when it reaches `.limit()`. */
function queryChain(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = () => chain;
  chain.innerJoin = () => chain;
  chain.where = () => chain;
  chain.limit = () => Promise.resolve(rows);
  return chain;
}

/** The first select reads the notification row. The second reads the step run and its run. */
function givenRows(notice: unknown[], step: unknown[]) {
  mockSelect.mockReturnValueOnce(queryChain(notice)).mockReturnValueOnce(queryChain(step));
}

beforeEach(() => {
  jest.clearAllMocks();
  // clearAllMocks keeps queued mockReturnValueOnce values. A test that stops early would leak them.
  mockSelect.mockReset();
  mockUpdate.mockReturnValue({ set: () => ({ where: mockUpdateWhere }) });
  mockUpdateWhere.mockResolvedValue(undefined);
  mockIsProductionGateStepRun.mockResolvedValue(false);
  mockGetUserPermissions.mockResolvedValue(new Set(['playbooks:run']));
  mockSubmitApprovalDecision.mockResolvedValue({ outcome: 'recorded', decision: 'approved', stepId: 'sign-off' });
  mockDecideGate.mockResolvedValue({ outcome: 'recorded', advanced: true, stepId: 'sign-off' });
  mockAdvanceRun.mockResolvedValue({ kind: 'advanced' });
});

describe('gateStepRunIdFromDedupeKey', () => {
  it('returns the step run for this user approval key', () => {
    expect(gateStepRunIdFromDedupeKey(`playbook-gate:${STEP_RUN_ID}:${USER}`, USER)).toBe(STEP_RUN_ID);
  });

  it('returns null when the key was written for another user', () => {
    expect(gateStepRunIdFromDedupeKey(`playbook-gate:${STEP_RUN_ID}:someone-else`, USER)).toBeNull();
  });

  it('returns null for any other notification key', () => {
    expect(gateStepRunIdFromDedupeKey('expiry:run-1', USER)).toBeNull();
    expect(gateStepRunIdFromDedupeKey(null, USER)).toBeNull();
  });

  it('returns null when the middle part is not a step run id', () => {
    expect(gateStepRunIdFromDedupeKey(`playbook-gate:not-a-uuid:${USER}`, USER)).toBeNull();
  });
});

describe('decideGateFromNotification', () => {
  it('records the decision through the legacy recorder, advances the run, and marks the row read', async () => {
    givenRows(
      [{ dedupeKey: `playbook-gate:${STEP_RUN_ID}:${USER}` }],
      [{ runId: 'run-1', project: 'Apex' }],
    );

    const result = await decideGateFromNotification({
      notificationId: NOTIFICATION_ID,
      userId: USER,
      decision: 'approved',
    });

    expect(result).toEqual({ decision: 'approved', outcome: 'recorded' });
    expect(mockGetUserPermissions).toHaveBeenCalledWith(USER, 'Apex');
    expect(mockSubmitApprovalDecision).toHaveBeenCalledWith({
      stepRunId: STEP_RUN_ID,
      runId: 'run-1',
      deciderUserId: USER,
      decision: 'approved',
    });
    expect(mockAdvanceRun).toHaveBeenCalledWith('run-1', 'sign-off');
    expect(mockUpdateWhere).toHaveBeenCalled();
  });

  it('uses the production recorder for a production gate step', async () => {
    mockIsProductionGateStepRun.mockResolvedValue(true);
    givenRows(
      [{ dedupeKey: `playbook-gate:${STEP_RUN_ID}:${USER}` }],
      [{ runId: 'run-1', project: 'Apex' }],
    );

    await decideGateFromNotification({ notificationId: NOTIFICATION_ID, userId: USER, decision: 'rejected' });

    expect(mockDecideGate).toHaveBeenCalledWith(expect.objectContaining({
      project: 'Apex',
      runId: 'run-1',
      stepRunId: STEP_RUN_ID,
      userId: USER,
      decision: 'rejected',
    }));
    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
    expect(mockGetUserPermissions).not.toHaveBeenCalled();
  });

  it('refuses a notification that does not belong to the caller, without recording anything', async () => {
    givenRows([], []);

    await expect(
      decideGateFromNotification({ notificationId: NOTIFICATION_ID, userId: USER, decision: 'approved' }),
    ).rejects.toBeInstanceOf(GateNotificationError);

    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('refuses a notification that is not an approval', async () => {
    givenRows([{ dedupeKey: 'expiry:run-1' }], []);

    await expect(
      decideGateFromNotification({ notificationId: NOTIFICATION_ID, userId: USER, decision: 'approved' }),
    ).rejects.toMatchObject({ status: 404 });

    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
  });

  it('refuses a malformed notification id before it reaches the database', async () => {
    await expect(
      decideGateFromNotification({ notificationId: 'not-a-uuid', userId: USER, decision: 'approved' }),
    ).rejects.toBeInstanceOf(GateNotificationError);

    expect(mockSelect).not.toHaveBeenCalled();
  });

  it('refuses when the step run no longer exists', async () => {
    givenRows([{ dedupeKey: `playbook-gate:${STEP_RUN_ID}:${USER}` }], []);

    await expect(
      decideGateFromNotification({ notificationId: NOTIFICATION_ID, userId: USER, decision: 'approved' }),
    ).rejects.toThrow('This approval no longer exists.');

    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
  });

  it('keeps the permission check: a legacy gate without playbooks:run is refused, and the row stays unread', async () => {
    mockGetUserPermissions.mockResolvedValue(new Set());
    givenRows(
      [{ dedupeKey: `playbook-gate:${STEP_RUN_ID}:${USER}` }],
      [{ runId: 'run-1', project: 'Apex' }],
    );

    await expect(
      decideGateFromNotification({ notificationId: NOTIFICATION_ID, userId: USER, decision: 'approved' }),
    ).rejects.toBeInstanceOf(ApprovalNotPermittedError);

    expect(mockSubmitApprovalDecision).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
