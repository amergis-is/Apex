/**
 * User Feedback module (GitHub issue #335).
 *
 * End users give one overall 1 to 5 rating plus an optional comment from a
 * prompt on Agent Home. The prompt shows at most once every
 * USER_FEEDBACK_COOLDOWN_DAYS days per user. A submit or a dismissal starts the
 * cooldown. `user_feedback_prompt_events` holds the events that drive the
 * cooldown and the response rate. Feedback never touches the Apex Backlog.
 */
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { appUsers, userFeedbackPromptEvents, userFeedbackResponses } from '../db/schema';
import {
  USER_FEEDBACK_COOLDOWN_DAYS,
  USER_FEEDBACK_DEFAULT_PAGE_SIZE,
  USER_FEEDBACK_MAX_COMMENT_LENGTH,
  USER_FEEDBACK_MAX_PAGE_SIZE,
  USER_FEEDBACK_TREND_WEEKS,
  isUserFeedbackRating,
  type UserFeedbackDistribution,
  type UserFeedbackListItem,
  type UserFeedbackListResponse,
  type UserFeedbackPromptStatus,
  type UserFeedbackRating,
  type UserFeedbackSummary,
  type UserFeedbackTrend,
  type UserFeedbackTrendPoint,
} from '../../shared/types/userFeedback';

const COOLDOWN_MS = USER_FEEDBACK_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

export class UserFeedbackError extends Error {
  readonly status: 400 | 409;
  readonly code: string;

  constructor(status: 400 | 409, code: string, message: string) {
    super(message);
    this.name = 'UserFeedbackError';
    this.status = status;
    this.code = code;
  }
}

/** The part of the Drizzle client that both `db` and a transaction offer. */
type Executor = Pick<typeof db, 'select' | 'insert'>;

export interface ParsedSubmit {
  rating: UserFeedbackRating;
  /** Trimmed. Null when the user wrote nothing. */
  comment: string | null;
}

/**
 * True while `lastEventAt` (the latest submitted or dismissed event) is less
 * than 30 x 24 hours before `now`. Exactly 30 days later the user is eligible.
 */
export function isInCooldown(lastEventAt: string | null, now: Date): boolean {
  if (!lastEventAt) return false;
  return now.getTime() - new Date(lastEventAt).getTime() < COOLDOWN_MS;
}

/** Validate a POST /responses body. Throws a 400 UserFeedbackError on bad input. */
export function parseSubmitBody(body: unknown): ParsedSubmit {
  const value = (body ?? {}) as Record<string, unknown>;
  if (!isUserFeedbackRating(value.rating)) {
    throw new UserFeedbackError(400, 'INVALID_RATING', 'rating must be a whole number from 1 to 5');
  }
  if (value.comment != null && typeof value.comment !== 'string') {
    throw new UserFeedbackError(400, 'INVALID_COMMENT', 'comment must be text');
  }
  const comment = typeof value.comment === 'string' ? value.comment.trim() : '';
  if (comment.length > USER_FEEDBACK_MAX_COMMENT_LENGTH) {
    throw new UserFeedbackError(
      400,
      'COMMENT_TOO_LONG',
      `Keep the comment under ${USER_FEEDBACK_MAX_COMMENT_LENGTH} characters.`,
    );
  }
  return { rating: value.rating, comment: comment || null };
}

async function latestCooldownEventAt(executor: Executor, userId: string): Promise<string | null> {
  const [row] = await executor
    .select({ createdAt: userFeedbackPromptEvents.createdAt })
    .from(userFeedbackPromptEvents)
    .where(and(
      eq(userFeedbackPromptEvents.userId, userId),
      inArray(userFeedbackPromptEvents.eventType, ['dismissed', 'submitted']),
    ))
    .orderBy(desc(userFeedbackPromptEvents.createdAt))
    .limit(1);
  return row?.createdAt ?? null;
}

/** GET /prompt: is this user outside the 30-day cooldown? */
export async function getPromptStatus(userId: string, now: Date = new Date()): Promise<UserFeedbackPromptStatus> {
  const last = await latestCooldownEventAt(db, userId);
  return { eligible: !isInCooldown(last, now) };
}

/**
 * Record that the prompt was shown. Writes nothing when the user is in the
 * cooldown, and writes at most one row per user per UTC day.
 */
export async function recordPromptShown(userId: string, now: Date = new Date()): Promise<void> {
  const last = await latestCooldownEventAt(db, userId);
  if (isInCooldown(last, now)) return;

  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const [alreadyShown] = await db
    .select({ id: userFeedbackPromptEvents.id })
    .from(userFeedbackPromptEvents)
    .where(and(
      eq(userFeedbackPromptEvents.userId, userId),
      eq(userFeedbackPromptEvents.eventType, 'shown'),
      gte(userFeedbackPromptEvents.createdAt, dayStart),
    ))
    .limit(1);
  if (alreadyShown) return;

  await db.insert(userFeedbackPromptEvents).values({ userId, eventType: 'shown' });
}

/** Record a dismissal. It starts the cooldown. Writes nothing when the user is already in the cooldown. */
export async function recordPromptDismissed(userId: string, now: Date = new Date()): Promise<void> {
  const last = await latestCooldownEventAt(db, userId);
  if (isInCooldown(last, now)) return;
  await db.insert(userFeedbackPromptEvents).values({ userId, eventType: 'dismissed' });
}

/**
 * Save a response and its `submitted` event in one transaction. A per-user
 * advisory lock makes a double-click or a second tab write one row. A second
 * submit inside the cooldown throws a 409.
 */
export async function submitFeedback(
  userId: string,
  input: ParsedSubmit,
  now: Date = new Date(),
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);
    const last = await latestCooldownEventAt(tx, userId);
    if (isInCooldown(last, now)) {
      throw new UserFeedbackError(409, 'COOLDOWN', 'You already sent feedback recently. Thank you.');
    }
    await tx.insert(userFeedbackResponses).values({
      userId,
      rating: input.rating,
      comment: input.comment,
    });
    await tx.insert(userFeedbackPromptEvents).values({ userId, eventType: 'submitted' });
  });
}

// ── Platform Admin reads ────────────────────────────────────────────────────

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}(:?\d{2})?)?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function roundTo2(value: number): number {
  return Math.round(value * 100) / 100;
}

function emptyDistribution(): UserFeedbackDistribution {
  return { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
}

/**
 * All-time KPIs: average rating, response count, star distribution, and the
 * response rate. Response rate = distinct users who submitted after being shown
 * the prompt / distinct users who were shown it, as a fraction from 0 to 1.
 * It is null when nobody was shown the prompt.
 */
export async function getFeedbackSummary(): Promise<UserFeedbackSummary> {
  const [ratingRows, rateRows] = await Promise.all([
    db
      .select({
        rating: userFeedbackResponses.rating,
        count: sql<number>`count(*)::int`,
      })
      .from(userFeedbackResponses)
      .groupBy(userFeedbackResponses.rating),
    db
      .select({
        shownUsers: sql<number>`count(distinct ${userFeedbackPromptEvents.userId}) filter (where ${userFeedbackPromptEvents.eventType} = 'shown')::int`,
        submittedUsers: sql<number>`count(distinct ${userFeedbackPromptEvents.userId}) filter (where ${userFeedbackPromptEvents.eventType} = 'submitted' and ${userFeedbackPromptEvents.userId} in (select user_id from user_feedback_prompt_events where event_type = 'shown'))::int`,
      })
      .from(userFeedbackPromptEvents),
  ]);

  const distribution = emptyDistribution();
  let responseCount = 0;
  let ratingTotal = 0;
  for (const row of ratingRows) {
    if (!isUserFeedbackRating(row.rating)) continue;
    distribution[row.rating] = row.count;
    responseCount += row.count;
    ratingTotal += row.rating * row.count;
  }

  const shownUsers = rateRows[0]?.shownUsers ?? 0;
  const submittedUsers = rateRows[0]?.submittedUsers ?? 0;
  return {
    averageRating: responseCount > 0 ? roundTo2(ratingTotal / responseCount) : null,
    responseCount,
    responseRate: shownUsers > 0 ? roundTo2(submittedUsers / shownUsers) : null,
    distribution,
  };
}

/** Monday (UTC) of the week that contains `date`, as a Date at 00:00 UTC. */
function mondayUtc(date: Date): Date {
  const dayStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return new Date(dayStart - sinceMonday * 24 * 60 * 60 * 1000);
}

/** The week-start dates (YYYY-MM-DD, Monday UTC) of the trend window, oldest first. */
export function trendWeekStarts(now: Date, weeks: number = USER_FEEDBACK_TREND_WEEKS): string[] {
  const currentMonday = mondayUtc(now).getTime();
  return Array.from({ length: weeks }, (_, index) =>
    new Date(currentMonday - (weeks - 1 - index) * WEEK_MS).toISOString().slice(0, 10));
}

/**
 * Weekly average rating and count for the last 12 weeks. Weeks with no
 * responses stay in the list with `responseCount: 0` and `averageRating: null`.
 */
export async function getFeedbackTrend(now: Date = new Date()): Promise<UserFeedbackTrend> {
  const weekStarts = trendWeekStarts(now);
  const weekExpr = sql<string>`to_char(date_trunc('week', ${userFeedbackResponses.createdAt} at time zone 'UTC'), 'YYYY-MM-DD')`;
  const rows = await db
    .select({
      weekStart: weekExpr,
      responseCount: sql<number>`count(*)::int`,
      averageRating: sql<number>`round(avg(${userFeedbackResponses.rating})::numeric, 2)::float8`,
    })
    .from(userFeedbackResponses)
    .where(gte(userFeedbackResponses.createdAt, `${weekStarts[0]}T00:00:00.000Z`))
    .groupBy(weekExpr);

  const byWeek = new Map(rows.map((row) => [row.weekStart, row]));
  const points: UserFeedbackTrendPoint[] = weekStarts.map((weekStart) => {
    const row = byWeek.get(weekStart);
    return row
      ? { weekStart, responseCount: row.responseCount, averageRating: row.averageRating }
      : { weekStart, responseCount: 0, averageRating: null };
  });
  return { points };
}

export interface FeedbackListQuery {
  rating?: UserFeedbackRating;
  cursor?: { createdAt: string; id: string };
  limit: number;
}

export function encodeFeedbackCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ c: createdAt, i: id }), 'utf8').toString('base64url');
}

function decodeFeedbackCursor(raw: string): { createdAt: string; id: string } {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { c?: unknown; i?: unknown };
    if (typeof parsed.c === 'string' && TIMESTAMP_RE.test(parsed.c) && typeof parsed.i === 'string' && UUID_RE.test(parsed.i)) {
      return { createdAt: parsed.c, id: parsed.i };
    }
  } catch {
    // fall through to the error below
  }
  throw new UserFeedbackError(400, 'INVALID_CURSOR', 'cursor is invalid');
}

/** Validate the query string of GET /responses. Throws a 400 UserFeedbackError on bad input. */
export function parseFeedbackListQuery(query: Record<string, unknown>): FeedbackListQuery {
  const result: FeedbackListQuery = { limit: USER_FEEDBACK_DEFAULT_PAGE_SIZE };

  if (query.rating !== undefined && query.rating !== '') {
    const rating = typeof query.rating === 'string' && /^\d+$/.test(query.rating) ? Number(query.rating) : NaN;
    if (!isUserFeedbackRating(rating)) {
      throw new UserFeedbackError(400, 'INVALID_RATING', 'rating must be a whole number from 1 to 5');
    }
    result.rating = rating;
  }

  if (query.limit !== undefined && query.limit !== '') {
    const limit = typeof query.limit === 'string' && /^\d+$/.test(query.limit) ? Number(query.limit) : NaN;
    if (!Number.isInteger(limit) || limit < 1 || limit > USER_FEEDBACK_MAX_PAGE_SIZE) {
      throw new UserFeedbackError(
        400,
        'INVALID_LIMIT',
        `limit must be a whole number from 1 to ${USER_FEEDBACK_MAX_PAGE_SIZE}`,
      );
    }
    result.limit = limit;
  }

  if (query.cursor !== undefined && query.cursor !== '') {
    if (typeof query.cursor !== 'string') {
      throw new UserFeedbackError(400, 'INVALID_CURSOR', 'cursor is invalid');
    }
    result.cursor = decodeFeedbackCursor(query.cursor);
  }

  return result;
}

/**
 * Written responses, newest first, with the sender's name and email. Keyset
 * pagination on (created_at, id) keeps pages stable when new feedback arrives.
 * The rating filter changes this list only; the KPIs always cover every rating.
 */
export async function listFeedbackResponses(query: FeedbackListQuery): Promise<UserFeedbackListResponse> {
  const conditions = [];
  if (query.rating !== undefined) {
    conditions.push(eq(userFeedbackResponses.rating, query.rating));
  }
  if (query.cursor) {
    conditions.push(
      sql`(${userFeedbackResponses.createdAt}, ${userFeedbackResponses.id}) < (${query.cursor.createdAt}::timestamptz, ${query.cursor.id}::uuid)`,
    );
  }

  const rows = await db
    .select({
      id: userFeedbackResponses.id,
      rating: userFeedbackResponses.rating,
      comment: userFeedbackResponses.comment,
      createdAt: userFeedbackResponses.createdAt,
      displayName: appUsers.displayName,
      email: appUsers.email,
    })
    .from(userFeedbackResponses)
    .innerJoin(appUsers, eq(userFeedbackResponses.userId, appUsers.oid))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(userFeedbackResponses.createdAt), desc(userFeedbackResponses.id))
    .limit(query.limit + 1);

  const page = rows.slice(0, query.limit);
  const items: UserFeedbackListItem[] = page.flatMap((row) =>
    isUserFeedbackRating(row.rating)
      ? [{
          id: row.id,
          rating: row.rating,
          comment: row.comment,
          createdAt: row.createdAt,
          userName: row.displayName || row.email || 'Unknown user',
          userEmail: row.email,
        }]
      : []);
  const last = page[page.length - 1];
  return {
    items,
    nextCursor: rows.length > query.limit && last ? encodeFeedbackCursor(last.createdAt, last.id) : null,
  };
}
