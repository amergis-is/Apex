/**
 * TBI-019 — the `notify` adapter.
 *
 * Covers VT-17 (a row is created and the step completes) and VT-18 (it still completes when the
 * downstream delivery channel is unconfigured or throwing). VT-19, that the row is readable through
 * the ordinary Notification Center path, needs a real database and lives in the integration suite.
 *
 * The Teams mock is the point of most of this file: `createNotification` fires
 * `sendTeamsNotification(...).catch(() => {})`, so a rejecting channel must be invisible to the
 * step. That is an easy property to break later by "improving" the error handling, and nothing else
 * would notice.
 */
const sendTeamsNotification = jest.fn().mockResolvedValue(undefined);
jest.mock('../services/teamsBotService', () => ({ sendTeamsNotification }));

const completeStepRun = jest.fn().mockResolvedValue(undefined);
jest.mock('../services/playbookSteps/stepRuns', () => ({
  ...jest.requireActual('../services/playbookSteps/stepRuns'),
  completeStepRun: (...args: unknown[]) => completeStepRun(...args),
}));

const insertReturning = jest.fn();
const mockGroupMemberRows = jest.fn();
jest.mock('../db/drizzle', () => ({
  db: {
    insert: () => ({ values: () => ({ returning: insertReturning }) }),
    // Both the group lookup and the run-owner lookup end in `.where(...)`, so one queue serves both.
    select: () => ({
      from: () => ({
        innerJoin: () => ({
          innerJoin: () => ({ where: () => mockGroupMemberRows() }),
          where: () => mockGroupMemberRows(),
        }),
      }),
    }),
    query: {
      notifications: { findFirst: jest.fn().mockResolvedValue(undefined) },
      notificationPreferences: { findFirst: jest.fn().mockResolvedValue(undefined) },
    },
  },
}));

import { executeNotifyStep } from '../services/playbookSteps/notifyAdapter';
import type { PlaybookStepExecutionContext } from '../services/playbookSteps/stepRuns';

const INITIATOR = 'initiator-oid';
const NOTIFICATION_ROW = {
  id: 'notification-1',
  userId: INITIATOR,
  type: 'background',
  title: 'Draft ready',
  body: 'Review when you can',
  link: '/playbooks',
  read: false,
  createdAt: '2026-09-19T12:00:00.000Z',
};

function contextWith(config: Record<string, unknown>): PlaybookStepExecutionContext {
  return {
    runId: 'run-1',
    stepRunId: 'step-run-1',
    stepId: 'tell-someone',
    stepType: 'notify',
    project: 'Apex',
    initiatorUserId: INITIATOR,
    config,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  insertReturning.mockResolvedValue([NOTIFICATION_ROW]);
  sendTeamsNotification.mockResolvedValue(undefined);
});

describe('VT-17 — the durable row is the step\u2019s artifact', () => {
  it('creates a notification and completes the step', async () => {
    const outcome = await executeNotifyStep(
      contextWith({ title: 'Draft ready', body: 'Review when you can', link: '/playbooks' })
    );

    expect(outcome.kind).toBe('completed');
    expect(outcome).toMatchObject({
      output: { notificationId: 'notification-1', recipientUserId: INITIATOR },
    });
    expect(completeStepRun).toHaveBeenCalledWith({
      stepRunId: 'step-run-1',
      output: {
        notificationId: 'notification-1',
        recipientUserId: INITIATOR,
        deliveries: [
          { recipientUserId: INITIATOR, notificationId: 'notification-1', teamsRequested: true },
        ],
      },
    });
  });

  it('sends to the run initiator when no recipient is named', async () => {
    await executeNotifyStep(contextWith({ title: 'Draft ready' }));

    // BR-003: the run acts as its initiator, and Phase 0 can resolve no other identity.
    expect(sendTeamsNotification).toHaveBeenCalledWith(INITIATOR, expect.anything());
  });

  it('sends to an explicit recipient when the config names one', async () => {
    await executeNotifyStep(contextWith({ title: 'Heads up', recipientUserId: 'someone-else' }));

    expect(sendTeamsNotification).toHaveBeenCalledWith('someone-else', expect.anything());
  });
});

describe('VT-18 — delivery failure is not step failure', () => {
  it('completes when the Teams channel rejects', async () => {
    sendTeamsNotification.mockRejectedValue(new Error('TEAMS_WEBHOOK_URL is not configured'));

    const outcome = await executeNotifyStep(contextWith({ title: 'Draft ready' }));

    expect(outcome.kind).toBe('completed');
    expect(completeStepRun).toHaveBeenCalledTimes(1);
  });

  it('records a skipped Teams recipient on the delivery and still completes', async () => {
    // The person has no bot installed. Only the in-app row reached them, and the step says so.
    sendTeamsNotification.mockResolvedValue('not_installed');

    const outcome = await executeNotifyStep(contextWith({ title: 'Draft ready' }));

    expect(outcome.kind).toBe('completed');
    expect(outcome).toMatchObject({
      output: { deliveries: [{ teamsRequested: true, teamsResult: 'not_installed' }] },
    });
  });

  it('records failed on the delivery when the Teams send rejects', async () => {
    sendTeamsNotification.mockRejectedValue(new Error('TEAMS_WEBHOOK_URL is not configured'));

    const outcome = await executeNotifyStep(contextWith({ title: 'Draft ready' }));

    expect(outcome).toMatchObject({
      output: { deliveries: [{ teamsRequested: true, teamsResult: 'failed' }] },
    });
  });

  it('depends on delivery failing as a rejection, so it checks that it does', () => {
    /*
     * `createNotification` isolates Teams with `sendTeamsNotification(...).catch(() => {})`. That
     * only works while the call returns a promise: a function throwing synchronously would blow
     * past the `.catch()` entirely, and the step would fail on an unconfigured webhook — the exact
     * outcome TBI-019 forbids.
     *
     * An async function cannot throw synchronously, so the guarantee holds today. This asserts the
     * real module rather than the mock, because the mock is what made the impossible look possible
     * while this test was being written.
     */
    const actual = jest.requireActual('../services/teamsBotService');
    expect(actual.sendTeamsNotification.constructor.name).toBe('AsyncFunction');
  });

  it('fails the step when the row itself cannot be written', async () => {
    // The other side of the line. A database failure is not a delivery failure, and swallowing it
    // would leave a run claiming it notified someone when nothing exists to be read.
    insertReturning.mockRejectedValue(new Error('duplicate key value'));

    await expect(executeNotifyStep(contextWith({ title: 'Draft ready' }))).rejects.toThrow(
      /duplicate key/
    );
    expect(completeStepRun).not.toHaveBeenCalled();
  });
});

describe('Part 4 item 5 — recipient kinds and channels', () => {
  it('sends to a named user when recipientKind is user', async () => {
    const outcome = await executeNotifyStep(
      contextWith({ title: 'Heads up', recipientKind: 'user', recipientUserId: 'someone-else' })
    );

    expect(outcome).toMatchObject({
      output: {
        notificationId: 'notification-1',
        recipientUserId: 'someone-else',
        deliveries: [
          { recipientUserId: 'someone-else', notificationId: 'notification-1', teamsRequested: true },
        ],
      },
    });
  });

  it('fails the step when recipientKind is user but no recipient is named', async () => {
    await expect(
      executeNotifyStep(contextWith({ title: 'Heads up', recipientKind: 'user' }))
    ).rejects.toThrow(/recipientKind is "user"/);
    expect(completeStepRun).not.toHaveBeenCalled();
  });

  it('writes one row per distinct group member and reports each delivery', async () => {
    mockGroupMemberRows.mockResolvedValue([
      { userId: 'member-a' },
      { userId: 'member-b' },
      { userId: 'member-a' },
    ]);
    insertReturning
      .mockResolvedValueOnce([{ ...NOTIFICATION_ROW, id: 'row-a', userId: 'member-a' }])
      .mockResolvedValueOnce([{ ...NOTIFICATION_ROW, id: 'row-b', userId: 'member-b' }]);

    const outcome = await executeNotifyStep(
      contextWith({ title: 'Release ready', recipientKind: 'group', groupName: 'QA' })
    );

    expect(outcome).toMatchObject({
      output: {
        notificationId: 'row-a',
        recipientUserId: 'member-a',
        deliveries: [
          { recipientUserId: 'member-a', notificationId: 'row-a', teamsRequested: true },
          { recipientUserId: 'member-b', notificationId: 'row-b', teamsRequested: true },
        ],
      },
    });
    expect(sendTeamsNotification).toHaveBeenCalledTimes(2);
  });

  it('fails the step and names the group when it has no members', async () => {
    mockGroupMemberRows.mockResolvedValue([]);

    await expect(
      executeNotifyStep(contextWith({ title: 'Release ready', recipientKind: 'group', groupName: 'QA' }))
    ).rejects.toThrow(/Notify group "QA" has no members/);
    expect(insertReturning).not.toHaveBeenCalled();
    expect(completeStepRun).not.toHaveBeenCalled();
  });

  it('fails the step when recipientKind is group but no groupName is set', async () => {
    await expect(
      executeNotifyStep(contextWith({ title: 'Release ready', recipientKind: 'group' }))
    ).rejects.toThrow(/no groupName/);
  });

  it('sends to the playbook owner when recipientKind is owner', async () => {
    mockGroupMemberRows.mockResolvedValue([
      {
        project: 'Apex',
        initiatorUserId: INITIATOR,
        definitionId: 'definition-1',
        definitionName: 'Release',
        ownerUserId: 'owner-1',
        graph: { nodes: [], edges: [] },
      },
    ]);

    const outcome = await executeNotifyStep(contextWith({ title: 'Ping owner', recipientKind: 'owner' }));

    expect(sendTeamsNotification).toHaveBeenCalledWith('owner-1', expect.anything());
    expect(outcome).toMatchObject({
      output: { recipientUserId: 'owner-1', deliveries: [{ recipientUserId: 'owner-1' }] },
    });
  });

  it('fails the step when the run cannot be found for an owner recipient', async () => {
    mockGroupMemberRows.mockResolvedValue([]);

    await expect(
      executeNotifyStep(contextWith({ title: 'Ping owner', recipientKind: 'owner' }))
    ).rejects.toThrow(/cannot find run/);
    expect(completeStepRun).not.toHaveBeenCalled();
  });

  it('skips the Teams push when channels leaves out teams, and still writes the row', async () => {
    const outcome = await executeNotifyStep(
      contextWith({ title: 'Draft ready', channels: ['in_app'] })
    );

    expect(insertReturning).toHaveBeenCalledTimes(1);
    expect(sendTeamsNotification).not.toHaveBeenCalled();
    expect(outcome).toMatchObject({
      output: { deliveries: [{ teamsRequested: false }] },
    });
  });
});

describe('TBI-032 VT-24 — descriptor output validation', () => {
  it('rejects malformed output before durable completion and names the field', async () => {
    insertReturning.mockResolvedValue([{ ...NOTIFICATION_ROW, id: 42 }]);

    await expect(executeNotifyStep(contextWith({ title: 'Draft ready' }))).rejects.toThrow(
      /notify.*output.*notificationId/i
    );
    expect(completeStepRun).not.toHaveBeenCalled();
  });
});
