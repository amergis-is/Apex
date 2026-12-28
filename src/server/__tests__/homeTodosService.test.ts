import type { SQL } from 'drizzle-orm';
import {
  HOME_TODOS_LIMIT_MESSAGE,
  HOME_TODOS_MAX_INCOMPLETE,
  HomeTodosError,
} from '../../shared/types/homeTodos';

interface RecordedCall {
  op: 'select' | 'insert' | 'update' | 'delete';
  where?: SQL;
  values?: unknown;
  set?: unknown;
}

jest.mock('../db/drizzle', () => {
  const calls: RecordedCall[] = [];
  const results: unknown[] = [];
  const errors: (unknown | undefined)[] = [];

  function chain(op: RecordedCall['op']) {
    const record: RecordedCall = { op };
    calls.push(record);
    const builder: Record<string, unknown> = {};
    const self = () => builder;
    Object.assign(builder, {
      from: self,
      orderBy: self,
      returning: self,
      where: (w: SQL) => { record.where = w; return builder; },
      values: (v: unknown) => { record.values = v; return builder; },
      set: (s: unknown) => { record.set = s; return builder; },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        const error = errors.shift();
        if (error) return Promise.reject(error).then(resolve, reject);
        return Promise.resolve(results.shift() ?? []).then(resolve, reject);
      },
    });
    return builder;
  }

  const db = {
    select: () => chain('select'),
    insert: () => chain('insert'),
    update: () => chain('update'),
    delete: () => chain('delete'),
  };

  return { db, __mock: { calls, results, errors } };
});

import * as drizzleModule from '../db/drizzle';
import {
  clearCompletedHomeTodos,
  createHomeTodo,
  deleteHomeTodo,
  listHomeTodos,
  normalizeHomeTodoTitle,
  patchHomeTodo,
} from '../services/homeTodosService';

const mock = (drizzleModule as unknown as {
  __mock: { calls: RecordedCall[]; results: unknown[]; errors: (unknown | undefined)[] };
}).__mock;

const USER = 'user-a';
const PROJECT = 'MaxView';

function queueResults(...items: unknown[]) {
  mock.results.push(...items);
}

function row(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'todo-1',
    userId: USER,
    project: PROJECT,
    title: 'Task one',
    completed: false,
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  mock.calls.length = 0;
  mock.results.length = 0;
  mock.errors.length = 0;
});

describe('normalizeHomeTodoTitle', () => {
  it('rejects empty titles', () => {
    expect(() => normalizeHomeTodoTitle('   ')).toThrow(HomeTodosError);
  });
});

describe('listHomeTodos', () => {
  it('orders by created_at descending', async () => {
    queueResults([
      row({ id: 'new', createdAt: '2026-01-02T00:00:00.000Z' }),
      row({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z' }),
    ]);
    const items = await listHomeTodos(USER, PROJECT);
    expect(items.map((i) => i.id)).toEqual(['new', 'old']);
    expect(mock.calls[0].op).toBe('select');
  });
});

describe('createHomeTodo', () => {
  it('rejects the 51st incomplete task', async () => {
    queueResults([{ value: HOME_TODOS_MAX_INCOMPLETE }]);
    await expect(createHomeTodo(USER, PROJECT, { title: 'One more' })).rejects.toMatchObject({
      code: 'LIMIT_REACHED',
      message: HOME_TODOS_LIMIT_MESSAGE,
    });
  });

  it('creates a trimmed title', async () => {
    queueResults([{ value: 0 }], [row({ title: 'Ship it' })]);
    const created = await createHomeTodo(USER, PROJECT, { title: '  Ship it  ' });
    expect(created.title).toBe('Ship it');
  });
});

describe('patchHomeTodo', () => {
  it('returns NOT_FOUND when the id is not owned', async () => {
    queueResults([]);
    await expect(
      patchHomeTodo(USER, PROJECT, 'missing', { completed: true }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('deleteHomeTodo', () => {
  it('returns NOT_FOUND for another users row', async () => {
    queueResults([]);
    await expect(deleteHomeTodo(USER, PROJECT, 'other')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});

describe('clearCompletedHomeTodos', () => {
  it('deletes only completed rows for the owner', async () => {
    queueResults([row({ completed: true }), row({ completed: true, id: 'todo-2' })]);
    const deleted = await clearCompletedHomeTodos(USER, PROJECT);
    expect(deleted).toBe(2);
    expect(mock.calls[0].op).toBe('delete');
  });
});