# Implementation Plan: Playbook runs list — My runs, Everyone, initiator names (V1)

Source spec: `spec/SPEC-playbook-runs-list-my-everyone.md`  
Primary issue: [GitHub #360](https://github.com/amergis-is/Apex/issues/360)

## Overview

Signed-in users who start playbook runs need the status list (`PlaybookStatusView`) to default to **only their runs**. They can switch to **Everyone** for the full project list with **starter display names** instead of raw Azure AD oids. API and projection stay backward compatible: callers that omit `filter` still get project-wide data (`PlaybooksManagePage`, `PlaybookDashboardPage`). No schema migration.

## Affected components

| Layer | Path | Change |
| --- | --- | --- |
| Shared types | `src/shared/types/playbook.ts` | Optional `initiatorName` on `PlaybookRunSummary`; extend `PlaybookRunFilter` with `'initiated-by-me'` |
| Projection | `src/server/services/playbookRunProjectionService.ts` | `listRuns` options: `assignedToUserId` \| `initiatorUserId`; batch `getDisplayNamesByIds`; preserve sort/cap/total |
| Routes | `src/server/routes/playbooks.ts` | Parse `filter=initiated-by-me`; 401 without session; allow both known filters |
| Hook | `src/client/hooks/usePlaybookRuns.ts` | Pass new filter; query key includes mode |
| Status view | `src/client/components/PlaybookStatusView.tsx` | My/Everyone control; session state; default My runs; respect `assigned-to-me` URL |
| List rows | `src/client/components/PlaybookRunList.tsx` | Render `initiatorName` with fallback; **You** in My runs |
| Styles | `src/client/components/PlaybookStatusView.module.css` | Scope toggle layout (match existing tab/segment patterns) |
| Tests | `playbookStatusRoutes.test.ts`, `playbook-run-projection.integration.test.ts`, `PlaybookStatusView.test.tsx` | New filter, projection, client defaults |

**Unchanged:** `getRun`, expand/detail, Live canvas links, gate panel, `PlaybooksManagePage` / `PlaybookDashboardPage` fetch shape, `playbooks:view` RBAC, E4 projection boundary (no `playbookEngine` imports).

## Architecture decisions

1. **`listRuns` filter API (service)** — Replace the third positional `assignedToUserId` with an options object, e.g. `ListRunsOptions { assignedToUserId?: string; initiatorUserId?: string }`. The route enforces mutual exclusion: one query param → one option. Avoids a fourth positional argument and keeps assigned-gate logic isolated.

2. **Initiator names on list** — After loading the page of runs, collect distinct `initiatorUserId` values and call `getDisplayNamesByIds` once per request (same module and pattern as `getRun` lines 184–188). Set optional `initiatorName` on each summary. Missing names: leave `null`; client shows `Unknown user` or a trimmed oid per spec assumption 6.

3. **API filter naming** — `filter=initiated-by-me` maps to `initiatorUserId = getUserId(req)`. Unknown `filter` → 400. No `filter` → project-wide **Everyone** semantics (backward compatible).

4. **Client list mode (V1)** — In-memory `scope: 'my' | 'everyone'` on `PlaybookStatusView` only. Not in URL or localStorage. Derive API filter: `my` → `initiated-by-me`; `everyone` → omit `filter`. When URL has `filter=assigned-to-me`, use that filter only, hide My/Everyone toggle, keep existing header/clear link (`playbook-clear-assigned-filter`).

5. **Query cache** — `queryKey: ['playbook-runs', project, filter ?? 'everyone']` so My and Everyone do not share stale pages. Existing `invalidateRunQueries` partial key `['playbook-runs', project]` still invalidates all modes.

6. **Row label in My runs** — `PlaybookRunList` accepts `initiatorDisplayMode: 'you' | 'name'` from the parent (or equivalent). My runs: prefer **You**; Everyone: use `initiatorName` + fallback. No new permission or server field for “you”.

## Interfaces and data

- **DB:** `playbook_runs.initiator_user_id` (existing). Initiator filter: `eq(playbookRuns.initiatorUserId, userId)` combined with project `where`.
- **Assigned-to-me path:** Unchanged — `listPendingGateRows` then `inArray(playbookRuns.id, runIds)`.
- **`PlaybookRunSummary`:** Add `initiatorName?: string | null` (optional for backward compatibility).
- **`PlaybookRunDetail`:** Already extends summary; inherits optional field when present.

## Migration and compatibility

| Concern | Decision |
| --- | --- |
| PostgreSQL migration | None |
| External API callers | No `filter` = same project-wide list as today |
| `listRuns` call sites | Update route + tests; integration tests use options object |
| Manage/Dashboard | Continue `usePlaybookRuns(project)` with no filter |

## Acceptance criteria mapping

| AC | Verification |
| --- | --- |
| 1 | Default My runs on open; API `initiated-by-me`; projection returns only initiator’s runs |
| 2 | Everyone omits filter; rows show display name |
| 3 | Toggle back to My runs refetches with `initiated-by-me` |
| 4 | Integration: sort order unchanged |
| 5 | Existing expand/Live canvas tests still pass |
| 6 | `total` matches filtered `where` in integration + UI total line |
| 7 | Route or projection tests + client test for default My runs fetch URL |

## Task list (index)

See `tasks/feature-todo.md` for full tasks, verification commands, and checkpoints.

### Phase 1: Types and projection
- Task 1: Shared types
- Task 2: `listRuns` initiator filter + display names + options refactor
- Task 3: Integration tests for initiator scope

### Checkpoint: Foundation
- Targeted integration + `npm run build`

### Phase 2: API
- Task 4: Route `initiated-by-me`
- Task 5: Route unit tests

### Phase 3: Client
- Task 6: `usePlaybookRuns`
- Task 7: `PlaybookRunList` initiator label
- Task 8: `PlaybookStatusView` toggle and wiring
- Task 9: Client tests

### Checkpoint: Complete
- Task 10: Full targeted test suite + lint + build

## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Breaking `listRuns` signature | Med | Update route and tests in same PR; options object documents both filters |
| Assigned vs My default confusion | Low | Hide scope toggle when `assigned-to-me` in URL; do not change assigned deep links |
| Stale TanStack cache between modes | Med | Distinct query keys per filter |
| Name batch on large pages | Low | Cap still 50; single batch lookup per page |

## Open questions

- None for V1 per resolved spec assumptions. URL/localStorage persistence is explicitly out of scope.

## Repository checks (PR gate)

```bash
npm run lint:check
npm run build
npm test -- playbookStatusRoutes playbookRunProjection PlaybookStatusView usePlaybookRuns
npm run test:integration -- playbook-run-projection
```
