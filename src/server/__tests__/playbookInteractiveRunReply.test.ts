/** `readInteractiveRunReply`: which runs it answers for, and which saved event it reads. */
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';

const selectRows = jest.fn();
const conditions: SQL[] = [];
const orderings: SQL[][] = [];

jest.mock('../db/drizzle', () => ({
  db: {
    select: () => {
      const chain: Record<string, unknown> = {};
      chain.from = () => chain;
      chain.where = (condition: SQL) => { conditions.push(condition); return chain; };
      chain.orderBy = (...order: SQL[]) => { orderings.push(order); return chain; };
      chain.limit = () => selectRows();
      return chain;
    },
  },
}));
jest.mock('../services/aiRunV2/artifactReader', () => ({ createArtifactReader: jest.fn() }));

import { readInteractiveRunReply } from '../services/playbookSteps/v2StepArtifacts';

const render = (part: SQL) => new PgDialect().sqlToQuery(part);

beforeEach(() => {
  selectRows.mockReset();
  conditions.length = 0;
  orderings.length = 0;
});

it.each([
  ['a document worker run', [{ transportVersion: 'servicebus-blob-v2' }]],
  ['an in-process run', [{ transportVersion: 'http-files-v1' }]],
  ['a run that does not exist', []],
])('leaves %s to the other reply sources', async (_name, rows) => {
  selectRows.mockResolvedValueOnce(rows);

  await expect(readInteractiveRunReply('run-1')).resolves.toBeUndefined();
  expect(selectRows).toHaveBeenCalledTimes(1);
});

it('reads the newest agent message of that run only', async () => {
  selectRows
    .mockResolvedValueOnce([{ transportVersion: 'dapr-actor-v2' }])
    .mockResolvedValueOnce([{ text: '  What would you like to build?\n' }]);

  await expect(readInteractiveRunReply('run-1')).resolves.toEqual({ text: 'What would you like to build?' });

  const where = render(conditions[1]);
  expect(where.params).toEqual(['run-1']);
  expect(where.sql).toContain(`->> 'type' = 'message'`);
  expect(where.sql).toContain(`-> 'message' ->> 'role' = 'agent'`);
  expect(orderings[0].map((order) => render(order).sql)).toEqual([
    expect.stringMatching(/"event_timestamp" desc$/),
    expect.stringMatching(/"sequence" desc$/),
  ]);
});

it.each([
  ['no message was saved', []],
  ['the message is blank', [{ text: '  ' }]],
])('returns no text when %s', async (_name, rows) => {
  selectRows
    .mockResolvedValueOnce([{ transportVersion: 'dapr-actor-v2' }])
    .mockResolvedValueOnce(rows);

  await expect(readInteractiveRunReply('run-1')).resolves.toEqual({ text: null });
});
