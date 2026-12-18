# Spec: User Feedback — V1

Source: GitHub issue [#335 Add proactive user feedback and Platform Admin insights](https://github.com/ryamiller-amergis/Apex/issues/335)
Branch: `feat/user-feedback-module`
Status: implemented (2026-12-18). See "Deviations from the approved spec" for the differences.

## Objective

Platform admins can review overall user feedback, track rating trends, and use the findings to improve Apex.

**Users**

- Apex end users submit feedback.
- Platform admins (super admins) review feedback and trends.

**End-user experience**

- The Apex home page shows a proactive feedback prompt.
- The prompt asks for one overall rating from 1 to 5.
- The prompt has an optional free-text field.
- The prompt shows at most once every 30 days per user.
- After a submit or a dismissal, the prompt stays hidden for 30 days.
- The prompt text tells the user that admins see the user's name and email with the response.

**Platform Admin experience**

- A new **User Feedback** tab in Platform Admin. Feedback stays separate from the Apex Backlog.
- KPIs above the list: average rating, response count, response rate, rating distribution (count per star).
- A rating trend chart, so admins see whether ratings improve over time.
- A list of individual written responses. Each row shows rating, text, date, user name, and user email.
- One filter on the list: rating (1 to 5).

**Data and domain boundaries**

- User feedback is its own domain. Feedback records never appear in Apex Backlog lists.
- Storage uses dedicated tables (decision in this spec; see Data Model).
- The spec reuses existing backend functions where they fit: `getUserId`/`getUserEmail`, `requireSuperAdmin`, `isFeatureEnabled`, Drizzle `db`, Recharts, TanStack Query patterns.

## Decisions (resolved with the product owner for V1)

| Question from the issue | Decision |
|---|---|
| Extra KPIs beyond average, count, response rate, trend | Add rating distribution (count per star). No others. |
| Free text optional or required | Optional for every rating. |
| Retention | Keep records until the user record is deleted (cascade on `app_users.oid`). No automatic deletion in V1. |
| Admin filters in V1 | Rating only. |
| Does the admin list show the sender | Yes. Show name and email. |
| Storage model | Dedicated tables: one for responses, one for prompt events. |
| Mounting the route in `src/server/index.ts` | Approved. Add `app.use('/api/user-feedback', ensureAuthenticated, userFeedbackRoutes)`. |
| Cooldown trigger | Cooldown starts only on submit or dismiss. A user who closes the tab sees the prompt again on the next Home visit. |
| KPI time window | All-time KPIs and a fixed 12-week weekly trend. No date switch in V1. |
| Privacy notice | The one-line notice (admins see name and email) is enough. |
| Flag rollout | Everyone at once. The `user-feedback` flag stays as an off switch, and its default targets all users. |

## Assumptions

1. The prompt shows only to users who can see Agent Home (`agent-home` flag and `home:view` permission).
2. The 30-day rule lives on the server per user (not `localStorage`), so it holds across devices and browsers.
3. The Platform Admin tab is super-admin only. All admin endpoints sit behind `requireSuperAdmin`. No new RBAC permission.
4. A user who closes the browser without submitting or dismissing is not in cooldown. The prompt shows again on the next Home visit. The prompt records a "shown" event once per user per day at most.
5. The 30 days run from the latest `submitted` or `dismissed` event for that user. Window = 30 x 24 hours, compared on the server in UTC.
6. Response rate = distinct users who submitted in the window / distinct users who were shown the prompt in the window.
7. The comment limit is 2,000 characters. The server trims whitespace and stores an empty comment as `NULL`.
8. KPIs cover all time. The trend chart covers the last 12 weeks in weekly buckets. Both are fixed in V1 (no date filter).
9. The rating filter changes the response list only. KPIs and the trend always cover all ratings.
10. The feature runs behind a feature flag named `user-feedback`, as other new user-facing features do. At launch the flag targets all users.
11. This spec file is saved at the repo root as `SPEC-user-feedback.md`, because the repo has no `spec/` folder.

## Tech Stack

- Client: React, TypeScript, Vite, CSS Modules, TanStack Query, Recharts (already in `package.json`).
- Server: Express, TypeScript, Drizzle ORM, PostgreSQL, `node-pg-migrate` SQL migrations.
- Tests: Jest (server and client projects), Testing Library.
- No new dependency.

## Commands

```
Dev:            npm run dev
Build:          npm run build
Test (all):     npx jest --no-coverage
Test (server):  npx jest --selectProjects server --no-coverage -- src/server/__tests__/userFeedbackService.test.ts
Test (client):  npx jest --selectProjects client --no-coverage -- src/client/components/__tests__/UserFeedbackPrompt.test.tsx
Lint:           npm run lint:check
Typecheck:      npx tsc -p tsconfig.client.json --noEmit
                npx tsc -p tsconfig.server.json --noEmit   (needs NODE_OPTIONS=--max-old-space-size=8192)
Migrate create: npm run migrate:create -- user-feedback
Migrate up:     npm run migrate:up
```

## Project Structure

New files:

```
migrations/<timestamp>_user-feedback.sql                       → two tables, constraints, indexes (up and down)
src/shared/types/userFeedback.ts                               → request and response types, constants (30-day window, limits)
src/server/services/userFeedbackService.ts                     → eligibility, record events, submit, KPIs, trend, list
src/server/routes/userFeedback.ts                              → end-user routes (status, events, submit)
src/client/hooks/useUserFeedback.ts                            → TanStack Query hooks (prompt, admin summary, trend, list)
src/client/components/UserFeedbackPrompt.tsx (+ .module.css)   → the Home prompt
src/client/components/PlatformAdminUserFeedback.tsx (+ .module.css) → admin tab: KPIs, chart, list
src/server/__tests__/userFeedbackService.test.ts
src/server/__tests__/userFeedbackRoutes.test.ts
src/client/components/__tests__/UserFeedbackPrompt.test.tsx
src/client/components/__tests__/PlatformAdminUserFeedback.test.tsx
```

Edited files:

```
src/server/db/schema.ts                     → add the two tables
src/server/routes/platformAdmin.ts          → add admin endpoints under /user-feedback (inside existing requireSuperAdmin)
src/client/components/AgentHome.tsx         → mount <UserFeedbackPrompt /> (same slot as PlaybookSpotlightBanner)
src/client/components/PlatformAdmin.tsx     → add the 'user-feedback' tab (flag-gated)
src/shared/types/featureFlags.ts            → add the USER_FEEDBACK_FLAG constant
src/server/index.ts                         → mount /api/user-feedback  (permission granted by the product owner; this one line only)
public/CHANGELOG.json                       → only when you ask for a changelog update
```

`.cursor/CODEMAP.md` changes only if a listed path moves. This spec adds no folder.

### Deviations from the approved spec

- The prompt mounts in `src/client/App.tsx`, not `AgentHome.tsx`. `AgentHome` stays mounted in a keepalive container, and the chat overlay covers banners inside it. The prompt records the "shown" event only while Home is active.
- Admin endpoints live in a new sub-router, `src/server/routes/userFeedbackAdmin.ts`, mounted in `platformAdmin.ts`.
- New test files: `userFeedbackAdminRoutes.test.ts` and `userFeedbackIsolation.test.ts`.
- The migration seeds the `user-feedback` flag as disabled. A Platform Admin turns it on with one `everyone` rule.
- `responseRate` is a fraction from 0 to 1. It counts only submitters who were shown the prompt, divided by users shown the prompt. It is `null` when no one was shown the prompt.

## Data Model

Two dedicated tables. No change to `feature_requests`, `workflow_message_feedback`, or `skill_signals`.

**`user_feedback_responses`** — one row per submitted response.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | default `gen_random_uuid()` |
| `user_id` | text NOT NULL | FK `app_users.oid`, `ON DELETE CASCADE` |
| `rating` | smallint NOT NULL | `CHECK (rating BETWEEN 1 AND 5)` |
| `comment` | text NULL | max 2,000 characters; trimmed; blank stored as `NULL` |
| `created_at` | timestamptz NOT NULL | default `now()` |

Indexes: `(created_at)`, `(rating, created_at)`, `(user_id, created_at)`.

**`user_feedback_prompt_events`** — one row per prompt event. It drives the 30-day rule and the response rate.

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | default `gen_random_uuid()` |
| `user_id` | text NOT NULL | FK `app_users.oid`, `ON DELETE CASCADE` |
| `event_type` | text NOT NULL | `CHECK (event_type IN ('shown','dismissed','submitted'))` |
| `created_at` | timestamptz NOT NULL | default `now()` |

Index: `(user_id, event_type, created_at)`.

Feedback has no link to the Apex Backlog or to any work item table.

## API

End-user routes (`/api/user-feedback`, `ensureAuthenticated`, `requirePermission('home:view')`, flag `user-feedback` on, otherwise 404):

| Route | Behavior |
|---|---|
| `GET /prompt` | Returns `{ eligible: boolean }`. Eligible when the user has no `submitted` or `dismissed` event in the last 30 days. |
| `POST /prompt/shown` | Records a `shown` event. At most one per user per UTC day (extra calls return 204 and write nothing). |
| `POST /prompt/dismiss` | Records a `dismissed` event. Starts the 30-day cooldown. |
| `POST /responses` | Body `{ rating: 1..5, comment?: string }`. Validates input. Inserts the response and a `submitted` event in one transaction. Returns 409 if the user is in cooldown. Returns 400 on invalid input. |

Admin routes (inside `platformAdmin.ts`, behind the existing `requireSuperAdmin`):

| Route | Behavior |
|---|---|
| `GET /api/platform-admin/user-feedback/summary` | `{ averageRating, responseCount, responseRate, distribution: {1..5} }` over all time. |
| `GET /api/platform-admin/user-feedback/trend` | Last 12 weekly buckets: `{ weekStart, averageRating, responseCount }`. |
| `GET /api/platform-admin/user-feedback/responses?rating=&cursor=&limit=` | Newest first. Optional `rating` filter. Cursor pagination, default 25, max 100. Each item has rating, comment, createdAt, userName, userEmail. |

## Code Style

Follow the existing route and service style. Example from `src/server/routes/homeDashboard.ts`:

```ts
router.get(
  '/',
  requirePermission('home:view'),
  requireProjectAccess(resolveRequestProject),
  async (req: Request, res: Response): Promise<void> => {
    try {
      const payload = await getHomeDashboard({ userId: getUserId(req) /* ... */ });
      res.json(payload);
    } catch (err) {
      console.error('[home-dashboard] GET / error:', err);
      res.status(500).json({ error: 'Failed to fetch home dashboard' });
    }
  },
);
```

Conventions for this module:

- Services hold the logic. Routes validate input, call the service, and map errors to status codes.
- Log prefix `[user-feedback]`.
- Drizzle only. Timestamps as `timestamptz` with `mode: 'string'`.
- Flag markers per `.cursor/skills/feature-flags/SKILL.md`; the check sits at the top-level entry, not deep in child code.
- Every interactive element has a `data-testid` (`user-feedback-prompt`, `user-feedback-rating-3`, `user-feedback-comment`, `user-feedback-submit`, `user-feedback-dismiss`, `platform-admin-user-feedback-tab`, and similar).
- CSS Modules and the Apex design tokens. No inline styles. Follow `.cursor/rules/ui-design-standards.mdc` and `react-coding-standards.mdc`. The admin list follows the `data-grid-ui` skill.
- Accessibility: the rating control is a labeled radio group usable with the keyboard; the prompt is a `region` with a visible close button.

## Testing Strategy

| Level | What | Where |
|---|---|---|
| Server service | Eligibility (no events, submitted 29 days ago, submitted 31 days ago, dismissed 29 and 31 days ago); `shown` throttle of one per day; submit writes response and event in one transaction; 409 inside cooldown; trim and blank comment becomes `NULL`; KPI math (average, distribution, response rate with zero denominator); trend buckets with empty weeks | `src/server/__tests__/userFeedbackService.test.ts` |
| Server route | 401/403/404 (flag off); input validation (rating 0, 6, 3.5, string; comment over 2,000 characters); admin routes reject non-super-admin users; pagination and rating filter | `src/server/__tests__/userFeedbackRoutes.test.ts` |
| Client component | Prompt hidden when not eligible; rating required before submit; optional comment; dismiss calls the API and hides the prompt; submit shows a thank-you state; error state keeps the form | `UserFeedbackPrompt.test.tsx` |
| Client component | Admin tab renders KPIs, distribution, chart, and list; rating filter; empty state; loading and error states | `PlatformAdminUserFeedback.test.tsx` |
| Regression | Apex Backlog queries return no feedback records (feedback tables are not read by any backlog service) | Covered by a grep-style assertion in the route test or a short review note in the PR |
| Manual | Submit on Home, see it in the admin tab; dismiss and confirm the prompt stays hidden; move the clock 30 days and confirm it returns | PR checklist |

Coverage target: every branch of eligibility and KPI math. No coverage threshold change.

## Boundaries

**Always**

- Run the focused Jest suites and both type-checks before each commit.
- Validate every input on the server (rating integer 1 to 5, comment length, event types).
- Keep feedback out of Apex Backlog queries and screens.
- Follow `.cursor/rules/postgresql-db.mdc` (Drizzle, `timestamptz`, migration plus `schema.ts` in sync).
- Put new ideas in "Out of Scope (Deferred)". Do not grow V1.

**Ask first**

- Any edit to `src/server/index.ts` beyond the single approved line that mounts `/api/user-feedback`.
- Editing `package.json`, `vite.config.ts`, `tsconfig*.json`, `jest.config.*`, CI files, or `.env.example`. The plan needs none of them.
- Running the migration against any shared or production database.
- Any change to the retention rule, the 30-day window, or the V1 KPI list.
- Updating `public/CHANGELOG.json` (use the `update-changelog` skill when you ask for it).

**Never**

- Store feedback in `feature_requests` or show it in Apex Backlog lists.
- Auto-create backlog items from feedback.
- Commit secrets or real user data.
- Remove or skip a failing test without approval.
- Change the existing feature-request or issue-reporting flows.

## Success Criteria

From the issue (preserved):

1. End users can submit an overall rating and written feedback from the home-page prompt.
2. A submit or a dismissal suppresses the prompt for that user for 30 days.
3. Platform admins can view overall feedback KPIs and rating trends.
4. Platform admins can review individual written responses.
5. Feedback does not appear in the Apex Backlog.

Testable detail added by this spec:

6. A rating from 1 to 5 submits with an empty comment. A rating of 0, 6, or a non-integer returns 400.
7. A comment over 2,000 characters returns 400. The prompt shows a character counter.
8. `GET /prompt` returns `eligible: false` for 30 x 24 hours after a submit or dismissal, and `true` after that.
9. A second `POST /responses` inside the cooldown returns 409 and writes no row.
10. KPIs match a hand-computed fixture: average, count, distribution, and response rate (submitted users / shown users).
11. The trend chart shows 12 weekly points. Weeks with no responses show a gap or a zero count, not a wrong average.
12. A user who is not a super admin gets 403 from every admin endpoint. The tab does not render for them.
13. With the `user-feedback` flag off, the prompt is hidden, the tab is hidden, and the end-user routes return 404.
14. Server and client type-checks, lint, and the new Jest suites pass.

## Out of Scope for This Version (from issue #335)

- Module-specific questions or ratings.
- Screen-specific feedback.
- Changes to the existing feature-request flow.
- Changes to the existing issue-reporting flow.
- Automatic creation of backlog items from feedback.
- A general-purpose questionnaire builder.

## Out of Scope (Deferred)

- Date-range, project, user-group, and "has written feedback" filters: V1 filters by rating only. Project and group filters also need the project stored on each response.
- Automatic deletion after a retention period: V1 keeps records until the user is deleted.
- Custom KPI time windows and trend granularity: V1 uses fixed all-time KPIs and a 12-week weekly trend.
- Export of responses to CSV: not requested.
- Replying to a user or notifying admins of new feedback: not requested.
- Anonymous submission option: the product owner chose named responses.
- Different prompt cadence per project or per group: one 30-day rule for all users.
- Sentiment or AI summary of written responses: not requested.

## Open Questions

None. All questions are resolved in the Decisions table. The spec waits for final approval.
