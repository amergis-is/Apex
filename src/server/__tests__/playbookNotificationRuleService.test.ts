/**
 * Part 4 item #5, layer 1: per-playbook lifecycle notification rules.
 *
 * The database, the run lookup, the group lookup, and the notification write are mocked. Each test
 * queues the rows the next select should return, in the order the service asks for them.
 */
const mockSelectQueue: unknown[][] = [];
const mockTransactionDelete = jest.fn().mockResolvedValue(undefined);
const mockTransactionInsertValues = jest.fn().mockResolvedValue(undefined);
const mockTransaction = jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
  fn({
    delete: () => ({ where: mockTransactionDelete }),
    insert: () => ({ values: mockTransactionInsertValues }),
  }),
);

jest.mock('../db/drizzle', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => {
          const rows = mockSelectQueue.shift() ?? [];
          return Object.assign(Promise.resolve(rows), { orderBy: () => Promise.resolve(rows) });
        },
      }),
    }),
    transaction: (fn: (tx: unknown) => Promise<unknown>) => mockTransaction(fn),
  },
}));

const mockLoadRunNotificationContext = jest.fn();
const mockListProjectGroupMemberIds = jest.fn();
jest.mock('../services/playbookNotificationRecipients', () => ({
  loadRunNotificationContext: (...args: unknown[]) => mockLoadRunNotificationContext(...args),
  listProjectGroupMemberIds: (...args: unknown[]) => mockListProjectGroupMemberIds(...args),
}));

const mockCreateNotification = jest.fn();
jest.mock('../services/notificationService', () => ({
  createNotification: (...args: unknown[]) => mockCreateNotification(...args),
}));

const mockListMutedUserIds = jest.fn();
jest.mock('../services/playbookSubscriptionService', () => ({
  listMutedUserIds: (...args: unknown[]) => mockListMutedUserIds(...args),
}));

import {
  dispatchPlaybookLifecycleNotifications,
  listPlaybookNotificationRules,
  normalizeNotificationRules,
  PlaybookNotificationRuleError,
  replacePlaybookNotificationRules,
} from '../services/playbookNotificationRuleService';

const PROJECT = 'Apex';
const DEFINITION_ID = '11111111-1111-4111-8111-111111111111';

const RUN_CONTEXT = {
  project: PROJECT,
  initiatorUserId: 'initiator-1',
  definitionId: DEFINITION_ID,
  definitionName: 'Release',
  ownerUserId: 'owner-1',
  graph: {
    nodes: [{ id: 'sign-off', title: 'Sign off' }],
    edges: [],
  },
};

function ruleRow(overrides: Record<string, unknown>) {
  return {
    id: 'rule-x',
    definitionId: DEFINITION_ID,
    eventKind: 'gate_waiting',
    recipientKind: 'owner',
    recipientTarget: null,
    channels: ['in_app', 'teams'],
    enabled: true,
    createdAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
  };
}

// Failed notices are logged on purpose. Silence the log so test output stays readable; the tests
// assert on the call itself.
jest.spyOn(console, 'warn').mockImplementation(() => undefined);

beforeEach(() => {
  jest.clearAllMocks();
  mockSelectQueue.length = 0;
  mockCreateNotification.mockImplementation(async (userId: string) => ({ id: `n-${userId}` }));
  mockLoadRunNotificationContext.mockResolvedValue(RUN_CONTEXT);
  mockListProjectGroupMemberIds.mockResolvedValue([]);
  mockListMutedUserIds.mockResolvedValue(new Set());
});

describe('normalizeNotificationRules', () => {
  it('accepts a valid rule and fills in default channels and enabled', () => {
    expect(
      normalizeNotificationRules([{ eventKind: 'run_failed', recipientKind: 'owner' }])
    ).toEqual([
      {
        eventKind: 'run_failed',
        recipientKind: 'owner',
        recipientTarget: null,
        channels: ['in_app', 'teams'],
        enabled: true,
      },
    ]);
  });

  it('trims and de-duplicates channels and keeps an explicit enabled flag', () => {
    const [rule] = normalizeNotificationRules([
      {
        eventKind: 'run_completed',
        recipientKind: 'specific_user',
        recipientTarget: '  user-9  ',
        channels: ['teams', 'teams'],
        enabled: false,
      },
    ]);
    expect(rule).toMatchObject({ recipientTarget: 'user-9', channels: ['teams'], enabled: false });
  });

  it.each([
    ['a list that is not an array', { rules: [] }, /rules must be a list/],
    ['an unknown event kind', [{ eventKind: 'run_paused', recipientKind: 'owner' }], /unknown eventKind/],
    ['an unknown recipient kind', [{ eventKind: 'run_failed', recipientKind: 'everyone' }], /unknown recipientKind/],
    [
      'a group rule without a target',
      [{ eventKind: 'run_failed', recipientKind: 'project_group' }],
      /needs a recipientTarget/,
    ],
    [
      'an owner rule that names a target',
      [{ eventKind: 'run_failed', recipientKind: 'owner', recipientTarget: 'x' }],
      /must not set recipientTarget/,
    ],
    [
      'an empty channel list',
      [{ eventKind: 'run_failed', recipientKind: 'owner', channels: [] }],
      /one or more channels/,
    ],
    [
      'an unknown channel',
      [{ eventKind: 'run_failed', recipientKind: 'owner', channels: ['email'] }],
      /one or more channels/,
    ],
    [
      'a non-boolean enabled flag',
      [{ eventKind: 'run_failed', recipientKind: 'owner', enabled: 'yes' }],
      /enabled must be true or false/,
    ],
  ])('rejects %s', (_label, input, message) => {
    expect(() => normalizeNotificationRules(input)).toThrow(message);
  });

  it('rejects more than 50 rules', () => {
    const many = Array.from({ length: 51 }, () => ({ eventKind: 'run_failed', recipientKind: 'owner' }));
    expect(() => normalizeNotificationRules(many)).toThrow(/at most 50/);
  });
});

describe('listPlaybookNotificationRules', () => {
  it('answers 404 for a malformed definition id without querying the database', async () => {
    await expect(
      listPlaybookNotificationRules({ project: PROJECT, definitionId: 'not-a-uuid' })
    ).rejects.toMatchObject({ status: 404 });
    expect(mockSelectQueue).toHaveLength(0);
  });

  it('answers 404 when the definition belongs to another project', async () => {
    mockSelectQueue.push([]);

    const error = await listPlaybookNotificationRules({
      project: 'Other',
      definitionId: DEFINITION_ID,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(PlaybookNotificationRuleError);
    expect(error).toMatchObject({ status: 404 });
  });

  it('returns the stored rules in camel case', async () => {
    mockSelectQueue.push([{ id: 'definition-row' }]);
    mockSelectQueue.push([
      ruleRow({ id: 'r1', recipientKind: 'project_group', recipientTarget: 'QA', channels: ['teams'] }),
    ]);

    await expect(
      listPlaybookNotificationRules({ project: PROJECT, definitionId: DEFINITION_ID })
    ).resolves.toEqual([
      {
        id: 'r1',
        eventKind: 'gate_waiting',
        recipientKind: 'project_group',
        recipientTarget: 'QA',
        channels: ['teams'],
        enabled: true,
      },
    ]);
  });
});

describe('replacePlaybookNotificationRules', () => {
  it('rejects a bad rule before it touches the database', async () => {
    await expect(
      replacePlaybookNotificationRules({
        project: PROJECT,
        definitionId: DEFINITION_ID,
        rules: [{ eventKind: 'nope', recipientKind: 'owner' }],
      })
    ).rejects.toMatchObject({ status: 400 });
    expect(mockTransaction).not.toHaveBeenCalled();
  });

  it('replaces the whole list in one transaction', async () => {
    mockSelectQueue.push([{ id: 'definition-row' }]); // assert in project, before the write
    mockSelectQueue.push([{ id: 'definition-row' }]); // assert again on the read-back
    mockSelectQueue.push([ruleRow({ id: 'new-rule' })]);

    const saved = await replacePlaybookNotificationRules({
      project: PROJECT,
      definitionId: DEFINITION_ID,
      rules: [{ eventKind: 'gate_waiting', recipientKind: 'owner' }],
    });

    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(mockTransactionDelete).toHaveBeenCalledTimes(1);
    expect(mockTransactionInsertValues).toHaveBeenCalledWith([
      expect.objectContaining({
        definitionId: DEFINITION_ID,
        eventKind: 'gate_waiting',
        recipientKind: 'owner',
        recipientTarget: null,
        channels: ['in_app', 'teams'],
        enabled: true,
      }),
    ]);
    expect(saved).toEqual([expect.objectContaining({ id: 'new-rule' })]);
  });

  it('clears the list when given an empty array and skips the insert', async () => {
    mockSelectQueue.push([{ id: 'definition-row' }]);
    mockSelectQueue.push([{ id: 'definition-row' }]);
    mockSelectQueue.push([]);

    await replacePlaybookNotificationRules({ project: PROJECT, definitionId: DEFINITION_ID, rules: [] });

    expect(mockTransactionDelete).toHaveBeenCalledTimes(1);
    expect(mockTransactionInsertValues).not.toHaveBeenCalled();
  });
});

describe('dispatchPlaybookLifecycleNotifications', () => {
  it('sends nothing when the Playbook has no rules for the event', async () => {
    mockSelectQueue.push([]);

    const told = await dispatchPlaybookLifecycleNotifications({ eventKind: 'run_failed', runId: 'run-1' });

    expect(told).toBe(0);
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it('sends nothing when the run cannot be found', async () => {
    mockLoadRunNotificationContext.mockResolvedValue(undefined);

    await expect(
      dispatchPlaybookLifecycleNotifications({ eventKind: 'run_failed', runId: 'missing' })
    ).resolves.toBe(0);
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it('gives a person named by two rules one notification with both channels', async () => {
    mockSelectQueue.push([
      ruleRow({ id: 'a', recipientKind: 'owner', channels: ['teams'] }),
      ruleRow({ id: 'b', recipientKind: 'owner', channels: ['in_app'] }),
      ruleRow({ id: 'c', recipientKind: 'initiator', channels: ['in_app'] }),
    ]);

    const told = await dispatchPlaybookLifecycleNotifications({
      eventKind: 'gate_waiting',
      runId: 'run-1',
      stepRunId: 'step-run-1',
      stepId: 'sign-off#2',
    });

    expect(told).toBe(2);
    expect(mockCreateNotification).toHaveBeenCalledTimes(2);
    expect(mockCreateNotification).toHaveBeenCalledWith(
      'owner-1',
      {
        type: 'playbook-action',
        title: 'Approval needed: Release',
        body: '"Sign off" is waiting for a decision.',
        link: '/playbooks/runs/run-1',
      },
      { channels: ['teams', 'in_app'], dedupeKey: 'playbook-rule:gate_waiting:run-1:step-run-1:owner-1' },
    );
    expect(mockCreateNotification).toHaveBeenCalledWith(
      'initiator-1',
      expect.objectContaining({ type: 'playbook-action' }),
      { channels: ['in_app'], dedupeKey: 'playbook-rule:gate_waiting:run-1:step-run-1:initiator-1' },
    );
  });

  it('expands a project group into its members and keys the notice to the run', async () => {
    mockListProjectGroupMemberIds.mockResolvedValue(['member-1', 'member-2']);
    mockSelectQueue.push([
      ruleRow({
        eventKind: 'run_completed',
        recipientKind: 'project_group',
        recipientTarget: 'QA',
        channels: ['in_app'],
      }),
    ]);

    await dispatchPlaybookLifecycleNotifications({ eventKind: 'run_completed', runId: 'run-2' });

    expect(mockListProjectGroupMemberIds).toHaveBeenCalledWith(PROJECT, 'QA');
    expect(mockCreateNotification).toHaveBeenCalledTimes(2);
    expect(mockCreateNotification).toHaveBeenCalledWith(
      'member-1',
      expect.objectContaining({ type: 'playbook-update', title: 'Playbook run completed: Release' }),
      { channels: ['in_app'], dedupeKey: 'playbook-rule:run_completed:run-2:run:member-1' },
    );
  });

  it('counts the people who were told when one write fails, and logs the failure', async () => {
    mockSelectQueue.push([ruleRow({ recipientKind: 'initiator' }), ruleRow({ recipientKind: 'owner' })]);
    mockCreateNotification.mockImplementation(async (userId: string) => {
      if (userId === 'initiator-1') throw new Error('row write failed');
      return { id: `n-${userId}` };
    });

    const told = await dispatchPlaybookLifecycleNotifications({ eventKind: 'gate_waiting', runId: 'run-3' });

    expect(told).toBe(1);
    expect(console.warn).toHaveBeenCalled();
  });

  it('never throws, so a failed notice cannot stop a run', async () => {
    mockLoadRunNotificationContext.mockRejectedValue(new Error('connection lost'));

    await expect(
      dispatchPlaybookLifecycleNotifications({ eventKind: 'run_failed', runId: 'run-4' })
    ).resolves.toBe(0);
    expect(console.warn).toHaveBeenCalled();
  });

  it('skips a user who muted the Playbook for a Run Update', async () => {
    mockSelectQueue.push([ruleRow({ eventKind: 'run_completed', recipientKind: 'initiator', channels: ['in_app'] })]);
    mockListMutedUserIds.mockResolvedValue(new Set(['initiator-1']));

    const told = await dispatchPlaybookLifecycleNotifications({ eventKind: 'run_completed', runId: 'run-6' });

    expect(mockListMutedUserIds).toHaveBeenCalledWith(DEFINITION_ID, ['initiator-1']);
    expect(told).toBe(0);
    expect(mockCreateNotification).not.toHaveBeenCalled();
  });

  it('still sends an Action Required notice to a user who muted the Playbook', async () => {
    mockSelectQueue.push([ruleRow({ eventKind: 'gate_waiting', recipientKind: 'initiator', channels: ['in_app'] })]);
    mockListMutedUserIds.mockResolvedValue(new Set(['initiator-1']));

    const told = await dispatchPlaybookLifecycleNotifications({
      eventKind: 'gate_waiting',
      runId: 'run-7',
      stepRunId: 'step-7',
      stepId: 'sign-off',
    });

    expect(mockListMutedUserIds).not.toHaveBeenCalled();
    expect(told).toBe(1);
    expect(mockCreateNotification).toHaveBeenCalledWith(
      'initiator-1',
      expect.objectContaining({ type: 'playbook-action' }),
      expect.anything(),
    );
  });

  it('builds the expired notice from the step title, not the raw id', async () => {
    mockSelectQueue.push([ruleRow({ eventKind: 'run_expired', recipientKind: 'initiator' })]);

    await dispatchPlaybookLifecycleNotifications({
      eventKind: 'run_expired',
      runId: 'run-5',
      stepRunId: 'step-run-5',
      stepId: 'sign-off',
    });

    expect(mockCreateNotification).toHaveBeenCalledWith(
      'initiator-1',
      expect.objectContaining({
        title: 'Playbook run expired: Release',
        body: '"Sign off" passed its deadline, so the run ended.',
      }),
      expect.anything(),
    );
  });
});