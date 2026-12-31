/**
 * Shared contract for the User Feedback module (GitHub issue #335).
 * One overall 1 to 5 rating plus an optional comment, asked on Agent Home
 * at most once every USER_FEEDBACK_COOLDOWN_DAYS days per user.
 */

/** Days a user stays out of the prompt after a submit or a dismissal. */
export const USER_FEEDBACK_COOLDOWN_DAYS = 30;

/** Longest comment the server accepts, after trimming. */
export const USER_FEEDBACK_MAX_COMMENT_LENGTH = 2000;

export const USER_FEEDBACK_MIN_RATING = 1;
export const USER_FEEDBACK_MAX_RATING = 5;

/** Number of weekly buckets the admin trend chart shows. */
export const USER_FEEDBACK_TREND_WEEKS = 12;

export const USER_FEEDBACK_DEFAULT_PAGE_SIZE = 25;
export const USER_FEEDBACK_MAX_PAGE_SIZE = 100;

export const USER_FEEDBACK_EVENT_TYPES = ['shown', 'dismissed', 'submitted'] as const;
export type UserFeedbackEventType = (typeof USER_FEEDBACK_EVENT_TYPES)[number];

/** Star value 1 to 5. */
export type UserFeedbackRating = 1 | 2 | 3 | 4 | 5;

// ── End-user routes (/api/user-feedback) ───────────────────────────────────

/** GET /api/user-feedback/prompt */
export interface UserFeedbackPromptStatus {
  eligible: boolean;
}

/** POST /api/user-feedback/responses */
export interface SubmitUserFeedbackRequest {
  rating: UserFeedbackRating;
  comment?: string;
}

export interface SubmitUserFeedbackResponse {
  ok: true;
}

// ── Platform Admin routes (/api/platform-admin/user-feedback) ───────────────

/** Count of responses per star. */
export type UserFeedbackDistribution = Record<UserFeedbackRating, number>;

/** GET /api/platform-admin/user-feedback/summary (all time) */
export interface UserFeedbackSummary {
  /** Null when there are no responses. */
  averageRating: number | null;
  responseCount: number;
  /**
   * Distinct users who submitted after being shown the prompt / distinct users who were shown it,
   * as a fraction from 0 to 1. Null when nobody was shown the prompt.
   */
  responseRate: number | null;
  distribution: UserFeedbackDistribution;
}

export interface UserFeedbackTrendPoint {
  /** Monday of the week, UTC, as YYYY-MM-DD. */
  weekStart: string;
  /** Null when the week has no responses. */
  averageRating: number | null;
  responseCount: number;
}

/** GET /api/platform-admin/user-feedback/trend */
export interface UserFeedbackTrend {
  points: UserFeedbackTrendPoint[];
}

export interface UserFeedbackListItem {
  id: string;
  rating: UserFeedbackRating;
  comment: string | null;
  createdAt: string;
  /** Falls back to the email when the user has no display name. */
  userName: string;
  userEmail: string | null;
}

/** GET /api/platform-admin/user-feedback/responses */
export interface UserFeedbackListResponse {
  items: UserFeedbackListItem[];
  /** Pass back as `cursor` to read the next page. Null on the last page. */
  nextCursor: string | null;
}

export function isUserFeedbackRating(value: unknown): value is UserFeedbackRating {
  return (
    typeof value === 'number'
    && Number.isInteger(value)
    && value >= USER_FEEDBACK_MIN_RATING
    && value <= USER_FEEDBACK_MAX_RATING
  );
}
