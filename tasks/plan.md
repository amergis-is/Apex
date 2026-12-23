# Implementation Plan: User Feedback — V1

Source spec: `SPEC-user-feedback.md` (approved 2026-12-18)
Issue: [#335](https://github.com/ryamiller-amergis/Apex/issues/335)
Branch: `feat/user-feedback-module`
Task list: `tasks/todo.md` (default target; no external tracker)

## Overview

Build a proactive 1 to 5 feedback prompt on Agent Home and a super-admin "User Feedback" tab in Platform Admin. The prompt shows at most once per 30 days per user. The admin tab shows KPIs, a 12-week trend, and a list of written responses. Data lives in two new tables. The feature sits behind the `user-feedback` flag.

## Architecture Decisions

- **Two dedicated tables** (`user_feedback_responses`, `user_feedback_prompt_events`). Feedback never shares a table with `feature_requests` or any backlog data. The events table gives the 30-day rule and the response rate.
- **Server owns the 30-day rule.** The server compares event times in UTC. The client never decides eligibility. The clock is an injectable parameter, so tests can move time.
- **One service, two route surfaces.** `userFeedbackService.ts` holds all logic. `routes/userFeedback.ts` serves end users. `platformAdmin.ts` gets thin admin handlers that call the same service (inside the existing `requireSuperAdmin`).
- **Submit is one transaction.** It takes `pg_advisory_xact_lock(hashtext(user_id))`, checks the cooldown, inserts the response, and inserts the `submitted` event. This stops a double-click from writing two rows. A second submit inside the cooldown returns 409.
- **Contract first.** Task 1 defines the request and response types in `src/shared/types/userFeedback.ts`. Client and server work then follow one contract.
- **Vertical slices.** The end-user flow (server + UI) ships first. The admin flow (server + UI) follows. Each slice works on its own.
- **Flag at the entry points.** The client flag check sits in `AgentHome.tsx` (around the prompt) and in `PlatformAdmin.tsx` (around the tab). The server check sits in `routes/userFeedback.ts`. Markers follow `.cursor/skills/feature-flags/SKILL.md`.
- **Flag creation is a launch step, not a migration.** Apex creates flags in Platform Admin > Feature Flags. For "everyone at once", an admin adds one rule of type `everyone` after deploy.
- **No new dependency.** Recharts is already in `package.json`.

## Dependency Graph

```
T1 contract + flag constant + schema + migration
 ├── T2 server: eligibility, events, submit ──── T3 Home prompt UI
 │        │                                         │
 │        └──── (Checkpoint A: end-user flow) ──────┘
 ├── T4 server: KPIs + trend  ── T5 server: response list
 │        │                          │
 │        └──── T6 admin tab: KPIs + chart ── T7 admin tab: list + rating filter
 │                                                  │
 │                                (Checkpoint B: admin flow)
 └── T8 hardening (isolation, flag off, a11y) ── T9 release prep and PR
```

T2 and T4 both edit `userFeedbackService.ts`, so they run in sequence. T3 can run next to T4 after T2 is done. T6 can start once T4's response shape is fixed (T1 already fixes it).

## Task List

See `tasks/todo.md` for the full task text. Index:

### Phase 1: Foundation
- [x] T1: Shared contract, flag constant, schema, and migration

### Phase 2: End-user flow
- [x] T2: Server — eligibility, prompt events, and submit
- [x] T3: Home prompt UI
- [x] Checkpoint A: end-user flow works end to end

### Phase 3: Admin flow
- [x] T4: Server — summary KPIs and weekly trend
- [x] T5: Server — response list with rating filter and pagination
- [x] T6: Admin tab — KPIs, distribution, and trend chart
- [x] T7: Admin tab — response list, rating filter, and pagination
- [x] Checkpoint B: admin flow works end to end

### Phase 4: Hardening and release
- [x] T8: Isolation, flag-off, and accessibility checks
- [x] T9: Release prep and PR
- [x] Checkpoint C: complete

## Risks and Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| `AgentHome` stays mounted when the user leaves Home (keepalive). A naive "shown" event would fire while Home is hidden. This inflates the denominator of the response rate. | High | Fire "shown" only when the prompt is visible and Home `isActive` is true. The server also keeps one `shown` row per user per UTC day. T3 has a test for both. |
| Double-click or two tabs write two responses. | Med | Advisory lock plus cooldown check inside one transaction. The client disables the button while the request runs. T2 tests the 409 path. |
| Response rate has a zero denominator before any prompt is shown. | Low | The service returns `null`. The UI shows "—". T4 tests it. |
| Weekly trend skips weeks with no responses and draws a wrong line. | Med | Generate all 12 weekly buckets (Monday, UTC) in the query. Weeks with no data return `responseCount: 0` and `averageRating: null`. The chart shows a gap. |
| The admin list exposes name and email. | Med | All admin endpoints sit behind `requireSuperAdmin`. T5 tests a 403 for other users. The prompt shows the privacy notice. |
| Migration runs on a shared or production database by mistake. | High | The spec makes this an "ask first" item. Tasks apply the migration to the local database only. |
| The server type-check runs out of memory, and it reports errors in files this work does not touch (`@cursor/sdk` and `pdf-parse` mismatch in local `node_modules`). | Med | Use `NODE_OPTIONS=--max-old-space-size=8192`. Judge success by errors in files this work touches. Do not fix the unrelated errors (out of scope). |
| Local checks of the migration and the manual flow need Postgres, Redis, and Dapr. Docker Desktop is off. | Low | Start Docker with `npm run dev` only when a manual check needs it. Ask before starting it. Jest tests mock the database. |
| Edits to `src/server/index.ts` break the scope-discipline rule. | Med | Only one line is approved: the `/api/user-feedback` mount. Do not touch anything else in that file. |
| The 30-day window is compared in two places (service and test) and drifts. | Low | One exported constant `USER_FEEDBACK_COOLDOWN_DAYS = 30` in the shared types file. |

## Open Questions

None. Resolved on 2026-12-18:

1. **PR shape.** One PR for the whole feature.
2. **Manual checks.** Run `npm run dev` once, after all changes are done (not at each checkpoint).

