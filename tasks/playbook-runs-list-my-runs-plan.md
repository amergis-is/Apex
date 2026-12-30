# Implementation Plan: Playbook runs list — My runs / Everyone toggle and starter name

Source spec: `spec/SPEC-playbook-runs-list-my-runs.md`  
Primary issue: [#363](https://github.com/amergis-is/Apex/issues/363)

## Overview

Extend the Epic 1 Phase 0 playbook **runs list** (`/playbooks?view=runs`) with a **My runs** / **Everyone** scope control, smart default selection based on whether the signed-in user has initiated any runs in the project, and **starter display name** on each row. The API gains `filter=initiated-by-me`. List reads stay on `playbookRunProjectionService` only. `?filter=assigned-to-me` deep links stay unchanged and hide the scope toggle.

## Affected components

| Layer       | Component / interface                                         | Change                                                                                                                                                     |
| ----------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared      | `PlaybookRunSummary` in `src/shared/types/playbook.ts`        | Add `initiatorDisplayName: string \| null`                                                                                                                 |
| Shared      | `PlaybookRunFilter`                                           | Union `'initiated-by-me'` (client query param; mutually exclusive with `assigned-to-me`)                                                                   |
| Projection  | `listRuns` in `playbookRunProjectionService.ts`               | Optional initiator filter via `eq(playbookRuns.initiatorUserId, …)`; batch `getDisplayNamesByIds` on page rows (same pattern as `getRun`)                  |
| API         | `GET /api/playbooks/runs` in `src/server/routes/playbooks.ts` | Branch `filter=initiated-by-me` → 401 without user, 400 for unknown filters; pass-through to projection (VT-10)                                            |
| Client hook | `usePlaybookRuns`                                             | Query key `['playbook-runs', project, filter]` includes `initiated-by-me` or omit for Everyone                                                             |
| View        | `PlaybookStatusView.tsx` + `PlaybookStatusView.module.css`    | Scope segmented control, initial mode probe, mode-specific hints and empty states, `data-testid` `playbook-runs-scope-my` / `playbook-runs-scope-everyone` |
| Rows        | `PlaybookRunList.tsx`                                         | Meta line: display name when present, else `initiatorUserId`                                                                                               |

## Architecture decisions

1. **Projection options object** — Replace the ambiguous third positional `assignedToUserId` with an optional `ListRunsOptions` (e.g. `{ assignedToUserId?: string; initiatorUserId?: string }`) enforced **mutually exclusive** in the route. Avoids overloading one string parameter for two semantics. Update the single assigned-to-me call site in `playbooks.ts`.
2. **Display name field** — List uses `initiatorDisplayName` per spec; run detail keeps `initiatorName` on `PlaybookRunDetail` (no rename in this PR).
3. **Initial mode** — On first load (not `assigned-to-me`), one lightweight `GET …&filter=initiated-by-me&limit=1` reads `total`. `total === 0` → select **Everyone** and fetch unfiltered list; else select **My runs** and fetch `initiated-by-me`. Brief combined loading state is acceptable; do not render an empty My runs list after the probe completes when `total === 0`.
4. **Scope state** — Client-only for the session (no localStorage). Manual toggle updates local state and refetches via TanStack Query.
5. **UI pattern** — Segmented buttons with `aria-pressed`, matching filter-pill patterns elsewhere (e.g. `DevWorkbenchView`); styles in `PlaybookStatusView.module.css`.
6. **Reads boundary** — No engine tables on the route; no schema migration (`initiator_user_id` already exists on `playbook_runs`).

## Data and compatibility

- **Migration:** None.
- **Backward compatible:** Unfiltered `GET /api/playbooks/runs` behavior unchanged. `assigned-to-me` still uses gate assignment via `listPendingGateRows`, not initiator id.
- **Notifications / Home:** `playbookAssignedToMeHref` and `/playbooks?filter=assigned-to-me` URLs unchanged.

## Task list index

See `tasks/playbook-runs-list-my-runs-todo.md` for ordered tasks, verification commands, and acceptance-criteria mapping.

### Phase 1: Types, projection, API, hook

- Task 1: Shared types and `ListRunsOptions`
- Task 2: Projection initiator filter + display names
- Task 3: Route `initiated-by-me`
- Task 4: `usePlaybookRuns` filter wiring

**Checkpoint: Foundation** — `npm run build`; `npm test -- --testPathPattern=playbookStatusRoutes`; projection integration if Task 2 merged.

### Phase 2: UI

- Task 5: `PlaybookStatusView` scope UX
- Task 6: `PlaybookRunList` starter label

**Checkpoint: Core UI** — Manual: `npm run dev` → `/playbooks?view=runs` as user with and without initiated runs.

### Phase 3: Automated tests (delivery; QA owns extra test planning)

- Task 7: Route unit tests
- Task 8: Projection integration tests for initiator filter
- Task 9: Client tests (`PlaybookStatusView`, row display name)

**Checkpoint: Complete** — `npm run build`, `npm test`, `npm run test:integration -- --testPathPattern=playbook-run-projection`, `npm run lint:eslint`, `npm run lint`; all spec acceptance criteria 1–8 covered.

## Acceptance criteria mapping

| AC                                             | Tasks                            |
| ---------------------------------------------- | -------------------------------- |
| 1 My runs default when user has initiated runs | 2, 3, 4, 5, 9                    |
| 2 Everyone default when no initiated runs      | 5, 9                             |
| 3 Toggle restores correct lists                | 3, 4, 5, 9                       |
| 4 Starter display name on rows                 | 2, 6, 9                          |
| 5 Newest first both modes                      | 2, 8 (regression)                |
| 6 Expand/detail/actions unchanged              | 9 (regression in existing tests) |
| 7 Everyone empty / others' runs                | 5, 9                             |
| 8 No toggle on assigned-to-me                  | 5, 9                             |

## Risks and mitigations

| Risk                                 | Impact | Mitigation                                                                      |
| ------------------------------------ | ------ | ------------------------------------------------------------------------------- |
| Third-param `listRuns` callers break | Med    | Grep repo; only `playbooks.ts` and integration tests call projection `listRuns` |
| Double fetch on first paint          | Low    | Accept probe + list; keep probe `limit=1`                                       |
| `getDisplayNamesByIds` missing user  | Low    | Set `initiatorDisplayName: null`; row falls back to id (AC4 spirit)             |
| Regression on assigned-to-me         | High   | Explicit tests; do not show toggle when URL has `filter=assigned-to-me`         |

## Open questions

None (spec decisions 1B, 2A, initial Everyone when zero initiator runs).
