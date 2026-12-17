/**
 * Part 4 item #5: a new Playbook starts with the plan's default notification rules. The owner gets a gate notice
 * in-app and in Teams. The rule is written in the same transaction as the definition.
 */
const insertedRows: Array<{ table: unknown; values: unknown }> = [];
const returningQueue: unknown[][] = [];
const transactionMock = jest.fn();

jest.mock('../db/drizzle', () => ({
  db: {
    transaction: (...args: unknown[]) => transactionMock(...args),
  },
}));

jest.mock('../db/schema', () => ({
  playbookDefinitions: { name: 'definitions' },
  playbookDefinitionVersions: { name: 'versions' },
  playbookNotificationRules: { name: 'notification_rules' },
  playbookRuns: { name: 'runs' },
  playbookTriggerSubscriptions: { name: 'triggers' },
  playbookVersionLayouts: { name: 'layouts' },
  buildRuns: { name: 'build_runs' },
  interviews: { name: 'interviews' },
}));

import { createDefinition } from '../services/playbookDefinitionService';

const PROJECT = 'Apex';
const DEFINITION = {
  id: 'def-new',
  project: PROJECT,
  name: 'Release check',
  description: null,
  createdBy: 'author-1',
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};
const DRAFT = {
  id: 'draft-1',
  definitionId: DEFINITION.id,
  versionNumber: 1,
  graph: { nodes: [], edges: [] },
  status: 'draft',
  publishedBy: null,
  publishedAt: null,
  createdAt: '2026-12-09T10:00:00.000Z',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  insertedRows.length = 0;
  returningQueue.length = 0;
  transactionMock.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) =>
    callback({
      insert: (table: unknown) => ({
        values: (values: unknown) => {
          insertedRows.push({ table, values });
          const rows = returningQueue.shift() ?? [];
          // Awaiting `values(...)` alone must work. The notification rule insert does this.
          return {
            returning: async () => rows,
            then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
              Promise.resolve(undefined).then(resolve, reject),
          };
        },
      }),
    }),
  );
});

describe('default notification rules for a new Playbook', () => {
  it('seeds the plan defaults on the new definition', async () => {
    returningQueue.push([DEFINITION], [DRAFT]);

    await createDefinition({
      project: PROJECT,
      name: DEFINITION.name,
      description: null,
      graph: { nodes: [], edges: [] },
      createdByUserId: 'author-1',
    } as never);

    const ruleInsert = insertedRows.find(
      (row) => (row.table as { name: string }).name === 'notification_rules',
    );
    const rule = (eventKind: string, recipientKind: string, channels: string[]) => ({
      definitionId: DEFINITION.id,
      eventKind,
      recipientKind,
      recipientTarget: null,
      channels,
      enabled: true,
    });
    expect(ruleInsert?.values).toEqual([
      rule('gate_waiting', 'owner', ['in_app', 'teams']),
      rule('run_failed', 'initiator', ['in_app', 'teams']),
      rule('run_failed', 'owner', ['in_app', 'teams']),
      rule('run_expired', 'initiator', ['in_app', 'teams']),
      rule('run_completed', 'initiator', ['in_app']),
    ]);
  });

  it('still returns the new definition and its draft', async () => {
    returningQueue.push([DEFINITION], [DRAFT]);

    const result = await createDefinition({
      project: PROJECT,
      name: DEFINITION.name,
      description: null,
      graph: { nodes: [], edges: [] },
      createdByUserId: 'author-1',
    } as never);

    expect(result.definition.id).toBe(DEFINITION.id);
    expect(result.draft.id).toBe(DRAFT.id);
  });
});

