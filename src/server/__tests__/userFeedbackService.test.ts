/**
 * User Feedback service (issue #335). The Drizzle client is mocked. Time-based
 * rules run through `isInCooldown` and an injected `now`, so the 29-day and
 * 31-day cases are exact.
 */
const mockSelectResults: unknown[][] = [];
const mockInsertValues = jest.fn(async (_values: unknown) => undefined);
const mockInsert = jest.fn((_table: unknown) => ({ values: mockInsertValues }));
const mockExecute = jest.fn(async (_query: unknown) => undefined);
const callOrder: string[] = [];

function makeSelectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {
    then: (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  for (const method of ['from', 'where', 'orderBy', 'limit', 'groupBy', 'innerJoin']) {
    chain[method] = () => chain;
  }
  return chain;
}

jest.mock('../db/drizzle', () => {
  const select = jest.fn(() => makeSelectChain(mockSelectResults.shift() ?? []));
  const insert = (table: unknown) => {
    callOrder.push('insert');
    return mockInsert(table);
  };
  const execute = (query: unknown) => {
    callOrder.push('lock');
    return mockExecute(query);
  };
  const tx = { select, insert, execute };
  return { db: { select, insert, execute, transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});

import {
  UserFeedbackError,
  encodeFeedbackCursor,
  getFeedbackSummary,
  getFeedbackTrend,
  getPromptStatus,
  isInCooldown,
  listFeedbackResponses,
  parseFeedbackListQuery,
  parseSubmitBody,
  recordPromptDismissed,
  recordPromptShown,
  submitFeedback,
  trendWeekStarts,
} from '../services/userFeedbackService';
import { userFeedbackPromptEvents, userFeedbackResponses } from '../db/schema';

const NOW = new Date('2026-12-18T15:00:00.000Z');
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS).toISOString();

async function expectError(promise: Promise<unknown>, status: number, code: string) {
  await expect(promise).rejects.toBeInstanceOf(UserFeedbackError);
  await promise.catch((err: UserFeedbackError) => {
    expect(err.status).toBe(status);
    expect(err.code).toBe(code);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSelectResults.length = 0;
  callOrder.length = 0;
});

describe('isInCooldown', () => {
  it('is false when the user never submitted or dismissed', () => {
    expect(isInCooldown(null, NOW)).toBe(false);
  });

  it('is true 29 days after the last event and false 31 days after', () => {
    expect(isInCooldown(daysAgo(29), NOW)).toBe(true);
    expect(isInCooldown(daysAgo(31), NOW)).toBe(false);
  });

  it('ends exactly 30 x 24 hours after the last event', () => {
    expect(isInCooldown(new Date(NOW.getTime() - 30 * DAY_MS + 1).toISOString(), NOW)).toBe(true);
    expect(isInCooldown(daysAgo(30), NOW)).toBe(false);
  });

  it('reads the timestamp format that PostgreSQL returns', () => {
    expect(isInCooldown('2026-12-17 15:00:00.123456+00', NOW)).toBe(true);
    expect(isInCooldown('2026-11-01 15:00:00+00', NOW)).toBe(false);
  });
});

describe('parseSubmitBody', () => {
  it('accepts a whole rating from 1 to 5 and an empty comment', () => {
    for (const rating of [1, 2, 3, 4, 5]) {
      expect(parseSubmitBody({ rating })).toEqual({ rating, comment: null });
    }
  });

  it('trims the comment and stores a blank comment as null', () => {
    expect(parseSubmitBody({ rating: 4, comment: '  Fast and clear.  ' })).toEqual({
      rating: 4,
      comment: 'Fast and clear.',
    });
    expect(parseSubmitBody({ rating: 4, comment: '   ' }).comment).toBeNull();
    expect(parseSubmitBody({ rating: 4, comment: null }).comment).toBeNull();
  });

  it.each([0, 6, 3.5, -1, '4', null, undefined, NaN])('rejects the rating %p', (rating) => {
    expect(() => parseSubmitBody({ rating })).toThrow(UserFeedbackError);
    try {
      parseSubmitBody({ rating });
    } catch (err) {
      expect((err as UserFeedbackError).status).toBe(400);
      expect((err as UserFeedbackError).code).toBe('INVALID_RATING');
    }
  });

  it('rejects a missing body', () => {
    expect(() => parseSubmitBody(undefined)).toThrow(UserFeedbackError);
  });

  it('rejects a comment that is not text', () => {
    expect(() => parseSubmitBody({ rating: 3, comment: 42 })).toThrow(/comment must be text/);
  });

  it('accepts 2,000 characters and rejects 2,001', () => {
    expect(parseSubmitBody({ rating: 3, comment: 'a'.repeat(2000) }).comment).toHaveLength(2000);
    expect(() => parseSubmitBody({ rating: 3, comment: 'a'.repeat(2001) })).toThrow(UserFeedbackError);
  });
});

describe('getPromptStatus', () => {
  it('is eligible when the user has no submitted or dismissed event', async () => {
    mockSelectResults.push([]);
    await expect(getPromptStatus('user-1', NOW)).resolves.toEqual({ eligible: true });
  });

  it('is not eligible 29 days after a submit or a dismissal', async () => {
    mockSelectResults.push([{ createdAt: daysAgo(29) }]);
    await expect(getPromptStatus('user-1', NOW)).resolves.toEqual({ eligible: false });
  });

  it('is eligible again 31 days after the last event', async () => {
    mockSelectResults.push([{ createdAt: daysAgo(31) }]);
    await expect(getPromptStatus('user-1', NOW)).resolves.toEqual({ eligible: true });
  });
});

describe('recordPromptShown', () => {
  it('writes a shown event for an eligible user who was not shown the prompt today', async () => {
    mockSelectResults.push([], []);
    await recordPromptShown('user-1', NOW);
    expect(mockInsert).toHaveBeenCalledWith(userFeedbackPromptEvents);
    expect(mockInsertValues).toHaveBeenCalledWith({ userId: 'user-1', eventType: 'shown' });
  });

  it('writes nothing when the user was already shown the prompt today', async () => {
    mockSelectResults.push([], [{ id: 'event-1' }]);
    await recordPromptShown('user-1', NOW);
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('writes nothing while the user is in the cooldown', async () => {
    mockSelectResults.push([{ createdAt: daysAgo(3) }]);
    await recordPromptShown('user-1', NOW);
    expect(mockInsert).not.toHaveBeenCalled();
  });
});

describe('recordPromptDismissed', () => {
  it('writes a dismissed event for an eligible user', async () => {
    mockSelectResults.push([]);
    await recordPromptDismissed('user-1', NOW);
    expect(mockInsertValues).toHaveBeenCalledWith({ userId: 'user-1', eventType: 'dismissed' });
  });

  it('keeps the first cooldown when the user dismisses again', async () => {
    mockSelectResults.push([{ createdAt: daysAgo(1) }]);
    await recordPromptDismissed('user-1', NOW);
    expect(mockInsert).not.toHaveBeenCalled();
  });
});

describe('submitFeedback', () => {
  it('takes the user lock, then saves the response and the submitted event', async () => {
    mockSelectResults.push([]);
    await submitFeedback('user-1', { rating: 5, comment: 'Great.' }, NOW);

    expect(callOrder).toEqual(['lock', 'insert', 'insert']);
    expect(mockInsert).toHaveBeenNthCalledWith(1, userFeedbackResponses);
    expect(mockInsertValues).toHaveBeenNthCalledWith(1, { userId: 'user-1', rating: 5, comment: 'Great.' });
    expect(mockInsert).toHaveBeenNthCalledWith(2, userFeedbackPromptEvents);
    expect(mockInsertValues).toHaveBeenNthCalledWith(2, { userId: 'user-1', eventType: 'submitted' });
  });

  it('saves a rating with no comment', async () => {
    mockSelectResults.push([]);
    await submitFeedback('user-1', { rating: 2, comment: null }, NOW);
    expect(mockInsertValues).toHaveBeenNthCalledWith(1, { userId: 'user-1', rating: 2, comment: null });
  });

  it('throws 409 and writes nothing inside the cooldown', async () => {
    mockSelectResults.push([{ createdAt: daysAgo(10) }]);
    await expectError(submitFeedback('user-1', { rating: 4, comment: null }, NOW), 409, 'COOLDOWN');
    expect(mockInsert).not.toHaveBeenCalled();
  });

  it('accepts a new response 31 days after the last one', async () => {
    mockSelectResults.push([{ createdAt: daysAgo(31) }]);
    await submitFeedback('user-1', { rating: 4, comment: null }, NOW);
    expect(mockInsert).toHaveBeenCalledTimes(2);
  });
});

describe('getFeedbackSummary', () => {
  it('computes the average, the count, the star distribution, and the response rate', async () => {
    mockSelectResults.push(
      [{ rating: 5, count: 3 }, { rating: 4, count: 1 }, { rating: 1, count: 1 }],
      [{ shownUsers: 10, submittedUsers: 5 }],
    );
    await expect(getFeedbackSummary()).resolves.toEqual({
      averageRating: 4,
      responseCount: 5,
      responseRate: 0.5,
      distribution: { 1: 1, 2: 0, 3: 0, 4: 1, 5: 3 },
    });
  });

  it('rounds the average to two decimals', async () => {
    mockSelectResults.push([{ rating: 5, count: 1 }, { rating: 4, count: 2 }], [{ shownUsers: 3, submittedUsers: 1 }]);
    const summary = await getFeedbackSummary();
    expect(summary.averageRating).toBe(4.33);
    expect(summary.responseRate).toBe(0.33);
  });

  it('returns null for the average and the rate when there is no data', async () => {
    mockSelectResults.push([], [{ shownUsers: 0, submittedUsers: 0 }]);
    await expect(getFeedbackSummary()).resolves.toEqual({
      averageRating: null,
      responseCount: 0,
      responseRate: null,
      distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
    });
  });

  it('returns a rate of 0 when users saw the prompt and nobody answered', async () => {
    mockSelectResults.push([], [{ shownUsers: 4, submittedUsers: 0 }]);
    const summary = await getFeedbackSummary();
    expect(summary.responseRate).toBe(0);
    expect(summary.averageRating).toBeNull();
  });
});

describe('trendWeekStarts', () => {
  it('lists 12 Mondays (UTC), oldest first, ending with the current week', () => {
    const weeks = trendWeekStarts(NOW);
    expect(weeks).toHaveLength(12);
    expect(weeks[0]).toBe('2026-09-28');
    expect(weeks[11]).toBe('2026-12-14');
  });

  it('keeps Sunday in the week that began on the Monday before it', () => {
    expect(trendWeekStarts(new Date('2026-12-20T23:59:59.000Z'))[11]).toBe('2026-12-14');
    expect(trendWeekStarts(new Date('2026-12-14T00:00:00.000Z'))[11]).toBe('2026-12-14');
    expect(trendWeekStarts(new Date('2026-12-13T23:59:59.000Z'))[11]).toBe('2026-12-07');
  });
});

describe('getFeedbackTrend', () => {
  it('returns all 12 weeks. Weeks with no responses show a count of 0 and a null average', async () => {
    mockSelectResults.push([
      { weekStart: '2026-12-14', responseCount: 4, averageRating: 4.25 },
      { weekStart: '2026-10-05', responseCount: 1, averageRating: 2 },
    ]);
    const { points } = await getFeedbackTrend(NOW);
    expect(points).toHaveLength(12);
    expect(points[11]).toEqual({ weekStart: '2026-12-14', responseCount: 4, averageRating: 4.25 });
    expect(points[1]).toEqual({ weekStart: '2026-10-05', responseCount: 1, averageRating: 2 });
    expect(points[0]).toEqual({ weekStart: '2026-09-28', responseCount: 0, averageRating: null });
    expect(points.filter((point) => point.responseCount === 0)).toHaveLength(10);
  });

  it('ignores rows outside the 12-week window', async () => {
    mockSelectResults.push([{ weekStart: '2025-01-06', responseCount: 9, averageRating: 5 }]);
    const { points } = await getFeedbackTrend(NOW);
    expect(points.every((point) => point.responseCount === 0)).toBe(true);
  });
});

describe('parseFeedbackListQuery', () => {
  const cursorId = '11111111-1111-4111-8111-111111111111';

  it('uses a page size of 25 when no query is given', () => {
    expect(parseFeedbackListQuery({})).toEqual({ limit: 25 });
  });

  it('accepts a rating, a limit, and a cursor', () => {
    const cursor = encodeFeedbackCursor('2026-12-18 14:00:00.123456+00', cursorId);
    expect(parseFeedbackListQuery({ rating: '2', limit: '100', cursor })).toEqual({
      rating: 2,
      limit: 100,
      cursor: { createdAt: '2026-12-18 14:00:00.123456+00', id: cursorId },
    });
  });

  it.each(['0', '6', '3.5', 'abc', '-1'])('rejects the rating %p', (rating) => {
    expect(() => parseFeedbackListQuery({ rating })).toThrow(UserFeedbackError);
  });

  it.each(['0', '101', 'abc', '1.5'])('rejects the limit %p', (limit) => {
    expect(() => parseFeedbackListQuery({ limit })).toThrow(UserFeedbackError);
  });

  it.each(['not-base64!', Buffer.from('{"c":"x","i":"y"}').toString('base64url'), Buffer.from('nope').toString('base64url')])(
    'rejects the cursor %p',
    (cursor) => {
      expect(() => parseFeedbackListQuery({ cursor })).toThrow(UserFeedbackError);
    },
  );

  it('rejects a cursor that is not text', () => {
    expect(() => parseFeedbackListQuery({ cursor: ['a', 'b'] })).toThrow(UserFeedbackError);
  });
});

describe('listFeedbackResponses', () => {
  const row = (n: number, overrides: Record<string, unknown> = {}) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    rating: 5 - n,
    comment: `Comment ${n}`,
    createdAt: `2026-12-1${n} 10:00:00.000000+00`,
    displayName: `User ${n}`,
    email: `user${n}@example.com`,
    ...overrides,
  });

  it('returns the first page and a cursor when more rows exist', async () => {
    mockSelectResults.push([row(3), row(2), row(1)]);
    const result = await listFeedbackResponses({ limit: 2 });
    expect(result.items.map((item) => item.id)).toEqual([row(3).id, row(2).id]);
    expect(result.items[0]).toEqual({
      id: row(3).id,
      rating: 2,
      comment: 'Comment 3',
      createdAt: row(3).createdAt,
      userName: 'User 3',
      userEmail: 'user3@example.com',
    });
    expect(result.nextCursor).toBe(encodeFeedbackCursor(row(2).createdAt, row(2).id));
  });

  it('returns no cursor on the last page', async () => {
    mockSelectResults.push([row(2), row(1)]);
    const result = await listFeedbackResponses({ limit: 2 });
    expect(result.items).toHaveLength(2);
    expect(result.nextCursor).toBeNull();
  });

  it('returns an empty list when there are no responses', async () => {
    mockSelectResults.push([]);
    await expect(listFeedbackResponses({ limit: 25 })).resolves.toEqual({ items: [], nextCursor: null });
  });

  it('falls back to the email, then to "Unknown user", when the name is missing', async () => {
    mockSelectResults.push([
      row(2, { displayName: null }),
      row(1, { displayName: null, email: null }),
    ]);
    const { items } = await listFeedbackResponses({ limit: 25 });
    expect(items[0].userName).toBe('user2@example.com');
    expect(items[1].userName).toBe('Unknown user');
    expect(items[1].userEmail).toBeNull();
  });

  it('keeps a response that has no comment', async () => {
    mockSelectResults.push([row(1, { comment: null })]);
    const { items } = await listFeedbackResponses({ limit: 25 });
    expect(items[0].comment).toBeNull();
  });
});
