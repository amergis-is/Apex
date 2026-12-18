# Task List: User Feedback — V1

Plan: `tasks/plan.md` · Spec: `SPEC-user-feedback.md` · Branch: `feat/user-feedback-module`

Focused test commands (run from the repo root):

- Server: `npx jest --selectProjects server --no-coverage -- <path>`
- Client: `npx jest --selectProjects client --no-coverage -- <path>`
- Client type-check: `npx tsc -p tsconfig.client.json --noEmit`
- Server type-check: `$env:NODE_OPTIONS='--max-old-space-size=8192'; npx tsc -p tsconfig.server.json --noEmit` (known unrelated errors: `cursorSdkAdapter`, `cursorCloudAgentClient`, `playbookSkillDraftService`)
- Lint (changed files): `$env:ESLINT_USE_FLAT_CONFIG='false'; npx eslint --ext .ts,.tsx <files>`

---

## Phase 1: Foundation

### Task 1: Shared contract, flag constant, schema, and migration

**Description:** Define the types and constants that client and server share. Add the two tables to the Drizzle schema. Add the SQL migration with constraints and indexes.

**Acceptance criteria:**
- [x] `src/shared/types/userFeedback.ts` exports the request and response types for every route in the spec, plus `USER_FEEDBACK_COOLDOWN_DAYS = 30`, `USER_FEEDBACK_MAX_COMMENT_LENGTH = 2000`, and the event type union.
- [x] `USER_FEEDBACK_FLAG = 'user-feedback'` is exported from `src/shared/types/featureFlags.ts`.
- [x] `schema.ts` and the migration define the same columns, `CHECK (rating BETWEEN 1 AND 5)`, the event type `CHECK`, `ON DELETE CASCADE` to `app_users.oid`, and the indexes from the spec.
- [x] The migration has a working `-- Down Migration`.

**Verification:**
- [x] Client and server type-checks show no new errors.
- [x] `npx jest --selectProjects server --no-coverage -- src/server/__tests__/schemaTableWidth.test.ts` still passes.
- [x] Migration SQL reviewed against `postgresql-db.mdc` (timestamptz, `gen_random_uuid()`, naming). Apply to the local database only, after you confirm Docker may start. If Docker stays off, review the SQL by reading only.

**Dependencies:** None

**Files likely touched:**
- `migrations/<timestamp>_user-feedback.sql` (create with `npm run migrate:create -- user-feedback`)
- `src/server/db/schema.ts`
- `src/shared/types/userFeedback.ts`
- `src/shared/types/featureFlags.ts`

**Estimated scope:** Medium (4 files)

---

## Phase 2: End-user flow

### Task 2: Server — eligibility, prompt events, and submit

**Description:** Build the service functions and end-user routes: prompt status, shown event, dismiss, and submit. Mount the router with the one approved line in `src/server/index.ts`.

**Acceptance criteria:**
- [x] `GET /api/user-feedback/prompt` returns `eligible: false` for 30 x 24 hours after the latest `submitted` or `dismissed` event, and `true` before and after.
- [x] `POST /prompt/shown` writes at most one `shown` row per user per UTC day. `POST /prompt/dismiss` writes a `dismissed` row.
- [x] `POST /responses` validates rating (integer 1 to 5) and comment (trimmed, max 2,000, blank stored as `NULL`). It writes the response and a `submitted` event in one transaction under the advisory lock. It returns 409 inside the cooldown and 400 on bad input.
- [x] All routes need login, `home:view`, and the `user-feedback` flag. With the flag off they return 404.

**Verification:**
- [x] `npx jest --selectProjects server --no-coverage -- src/server/__tests__/userFeedbackService.test.ts src/server/__tests__/userFeedbackRoutes.test.ts`
- [x] Server type-check shows no errors in the files this task touches.
- [x] Lint passes on the changed files.

**Dependencies:** Task 1

**Files likely touched:**
- `src/server/services/userFeedbackService.ts`
- `src/server/routes/userFeedback.ts`
- `src/server/index.ts` (one line: the mount)
- `src/server/__tests__/userFeedbackService.test.ts`
- `src/server/__tests__/userFeedbackRoutes.test.ts`

**Estimated scope:** Medium (5 files)

### Task 3: Home prompt UI

**Description:** Build the prompt component and mount it on Agent Home. It shows a 1 to 5 radio group, an optional comment with a character counter, the privacy notice, and Submit and Dismiss buttons.

**Acceptance criteria:**
- [x] The prompt shows only when the flag is on, `GET /prompt` says `eligible`, and Home `isActive` is true.
- [x] A rating is required before Submit is enabled. The comment is optional. The counter shows the 2,000 limit.
- [x] Submit and Dismiss call the API, then hide the prompt. Submit shows a short thank-you. An error keeps the form and shows a message.
- [x] The button is disabled while a request runs (no double submit).
- [x] The `shown` event fires once per mount while the prompt is visible and Home is active. It does not fire when Home is hidden.
- [x] Every control has a `data-testid`. The rating control is a labeled radio group usable with the keyboard.

**Verification:**
- [x] `npx jest --selectProjects client --no-coverage -- src/client/components/__tests__/UserFeedbackPrompt.test.tsx`
- [x] Client type-check shows no errors. Lint passes on the changed files.
- [x] Manual check (needs the dev stack): flag on, open Home, submit a rating, confirm one row in the database and no prompt on reload.

**Dependencies:** Task 2

**Files likely touched:**
- `src/client/hooks/useUserFeedback.ts`
- `src/client/components/UserFeedbackPrompt.tsx`
- `src/client/components/UserFeedbackPrompt.module.css`
- `src/client/components/AgentHome.tsx`
- `src/client/components/__tests__/UserFeedbackPrompt.test.tsx`

**Estimated scope:** Medium (5 files)

### Checkpoint A: End-user flow
- [x] All Task 1 to 3 tests pass. Client type-check is clean. Server type-check has no new errors.
- [x] A user can submit a rating and a comment. The prompt stays hidden for 30 days after a submit or a dismissal.
- [x] Review with human before Phase 3.

---

## Phase 3: Admin flow

### Task 4: Server — summary KPIs and weekly trend

**Description:** Add service queries and the two super-admin endpoints for the KPIs and the 12-week trend.

**Acceptance criteria:**
- [x] `GET /api/platform-admin/user-feedback/summary` returns average rating, response count, response rate, and count per star over all time. Response rate = distinct users who submitted / distinct users who were shown the prompt. It is `null` when nobody was shown the prompt.
- [x] `GET .../trend` returns 12 weekly buckets (Monday, UTC). Empty weeks return `responseCount: 0` and `averageRating: null`.
- [x] Both endpoints return 403 for any user who is not a super admin.

**Verification:**
- [x] `npx jest --selectProjects server --no-coverage -- src/server/__tests__/userFeedbackService.test.ts src/server/__tests__/userFeedbackRoutes.test.ts` (new KPI, zero-denominator, empty-week, and 403 cases)
- [x] Server type-check shows no errors in the files this task touches. Lint passes.

**Dependencies:** Task 2

**Files likely touched:**
- `src/server/services/userFeedbackService.ts`
- `src/server/routes/platformAdmin.ts`
- `src/server/__tests__/userFeedbackService.test.ts`
- `src/server/__tests__/userFeedbackRoutes.test.ts`

**Estimated scope:** Medium (4 files)

### Task 5: Server — response list with rating filter and pagination

**Description:** Add the list endpoint. It joins `app_users` for name and email, filters by rating, and pages by cursor.

**Acceptance criteria:**
- [x] `GET .../responses` returns newest first with rating, comment, createdAt, userName, and userEmail. A user without a display name falls back to the email.
- [x] `rating` accepts 1 to 5 and filters the list only. Other values return 400.
- [x] Cursor pagination works: default 25, max 100, no repeated or missing rows across pages.
- [x] Returns 403 for any user who is not a super admin.

**Verification:**
- [x] `npx jest --selectProjects server --no-coverage -- src/server/__tests__/userFeedbackService.test.ts src/server/__tests__/userFeedbackRoutes.test.ts`
- [x] Server type-check shows no errors in the files this task touches. Lint passes.

**Dependencies:** Task 4

**Files likely touched:**
- `src/server/services/userFeedbackService.ts`
- `src/server/routes/platformAdmin.ts`
- `src/server/__tests__/userFeedbackService.test.ts`
- `src/server/__tests__/userFeedbackRoutes.test.ts`

**Estimated scope:** Medium (4 files)

### Task 6: Admin tab — KPIs, distribution, and trend chart

**Description:** Add the "User Feedback" tab to Platform Admin. It shows KPI tiles, the star distribution, and the 12-week trend (Recharts).

**Acceptance criteria:**
- [x] The tab appears only for super admins with the `user-feedback` flag on. It sits behind the flag markers at the tab entry point.
- [x] KPI tiles show average rating, response count, and response rate ("—" when `null`).
- [x] The distribution shows the count per star. The trend chart shows 12 weekly points with gaps for empty weeks.
- [x] Loading, error, and empty states exist. Every element has a `data-testid`.

**Verification:**
- [x] `npx jest --selectProjects client --no-coverage -- src/client/components/__tests__/PlatformAdminUserFeedback.test.tsx src/client/components/__tests__/PlatformAdmin.test.tsx`
- [x] Client type-check shows no errors. Lint passes on the changed files.

**Dependencies:** Task 4

**Files likely touched:**
- `src/client/hooks/useUserFeedback.ts`
- `src/client/components/PlatformAdminUserFeedback.tsx`
- `src/client/components/PlatformAdminUserFeedback.module.css`
- `src/client/components/PlatformAdmin.tsx`
- `src/client/components/__tests__/PlatformAdminUserFeedback.test.tsx`

**Estimated scope:** Medium (5 files)

### Task 7: Admin tab — response list, rating filter, and pagination

**Description:** Add the list below the KPIs. It follows the `data-grid-ui` skill layout, with a rating filter and a "Load more" control.

**Acceptance criteria:**
- [x] Each row shows rating, comment, date, user name, and user email. Long comments wrap and do not break the layout.
- [x] The rating filter (All, 1 to 5) changes the list only. KPIs and the chart stay the same.
- [x] "Load more" appends the next page. The list has empty, loading, and error states.

**Verification:**
- [x] `npx jest --selectProjects client --no-coverage -- src/client/components/__tests__/PlatformAdminUserFeedback.test.tsx`
- [x] Client type-check shows no errors. Lint passes on the changed files.
- [x] Manual check (needs the dev stack): submit three ratings, open the tab, confirm the KPIs, the filter, and the rows.

**Dependencies:** Task 5, Task 6

**Files likely touched:**
- `src/client/components/PlatformAdminUserFeedback.tsx`
- `src/client/components/PlatformAdminUserFeedback.module.css`
- `src/client/hooks/useUserFeedback.ts`
- `src/client/components/__tests__/PlatformAdminUserFeedback.test.tsx`

**Estimated scope:** Medium (4 files)

### Checkpoint B: Admin flow
- [x] All Task 1 to 7 tests pass. Both type-checks have no new errors.
- [x] A super admin sees KPIs, the trend, and individual responses. A non-super-admin cannot reach any admin endpoint.
- [x] Review with human before Phase 4.

---

## Phase 4: Hardening and release

### Task 8: Isolation, flag-off, and accessibility checks

**Description:** Prove the spec's boundary rules with tests. Fix any gap found.

**Acceptance criteria:**
- [x] A test shows that no backlog service or route reads `user_feedback_*` tables, and feedback never appears in Apex Backlog results.
- [x] With the flag off: the prompt is hidden, the tab is hidden, and the end-user routes return 404.
- [x] The prompt and the admin list pass a keyboard check (tab order, radio arrows, Escape or the close button dismisses).

**Verification:**
- [x] `npx jest --selectProjects server --no-coverage -- src/server/__tests__/userFeedbackRoutes.test.ts`
- [x] `npx jest --selectProjects client --no-coverage -- src/client/components/__tests__/UserFeedbackPrompt.test.tsx src/client/components/__tests__/PlatformAdmin.test.tsx`

**Dependencies:** Task 3, Task 7

**Files likely touched:**
- `src/server/__tests__/userFeedbackRoutes.test.ts`
- `src/client/components/__tests__/UserFeedbackPrompt.test.tsx`
- `src/client/components/__tests__/PlatformAdmin.test.tsx`

**Estimated scope:** Small (3 files)

### Task 9: Release prep and PR

**Description:** Run the full verification, fold the outcome into the spec, and open the PR.

**Acceptance criteria:**
- [x] `npm run lint:check` passes (includes the codemap path check). `.cursor/CODEMAP.md` needs no change unless a listed path moved.
- [x] Both type-checks show no errors in the touched files. All new Jest suites pass.
- [x] `SPEC-user-feedback.md` status is set to implemented. The PR description links the spec and the issue, and lists these launch steps: apply the migration, create the `user-feedback` flag with one `everyone` rule in Platform Admin.
- [x] `public/CHANGELOG.json` is untouched unless you ask for it.

**Verification:**
- [x] `npm run lint:check`
- [x] `npx jest --no-coverage -- userFeedback UserFeedback PlatformAdmin`
- [x] PR opened from `feat/user-feedback-module` (link given to you; `gh` is not installed).

**Dependencies:** Task 8

**Files likely touched:**
- `SPEC-user-feedback.md`

**Estimated scope:** XS (1 file)

### Checkpoint C: Complete
- [x] All success criteria in `SPEC-user-feedback.md` are met.
- [x] Ready for human review.

