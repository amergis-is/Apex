# Spec Delta: Playbook runs list — My runs, Everyone toggle, initiator display names — V1

Status: proposed

## Filed issues

- Primary: [#360 — Playbook runs list: My runs default, Everyone toggle, initiator display names](https://github.com/amergis-is/Apex/issues/360)

## Original behavior (unchanged baseline)

Shipped Playbook run discovery is defined by Epic 1 status-view work and the Apex-owned projection:

- **Design reference:** `design-docs/playbook-epic-1-phase-0.plan.md` — TBI-025 (status view reads only `playbookRunProjectionService`), PBI-002/PBI-003 (rendering and empty state).
- **List API:** `GET /api/playbooks/runs?project=&limit=` returns project-wide runs, newest first (`desc(playbookRuns.startedAt)`), page capped at 50 (`MAX_RUN_PAGE`), with accurate `total` from the same filter (`playbookRunProjectionService.listRuns`).
- **Optional filter today:** `filter=assigned-to-me` restricts to runs where the signed-in user has pending approval gates (`listPendingGateRows`); unrelated to initiator.
- **UI:** `PlaybookStatusView` (`/playbooks?view=runs`, or `?filter=` / `?run=` deep links) shows `PlaybookRunList`. Each row shows raw `initiatorUserId` in meta (`PlaybookRunList.tsx`). Run detail (`getRun`) already resolves `initiatorName`; list summaries do not.
- **Permissions:** `playbooks:view` gates the list; no change to who may see a run beyond existing rules.
- **Other clients:** `PlaybooksManagePage` and `PlaybookDashboardPage` call `usePlaybookRuns(project)` without a filter and use project-wide data for stats and per-definition recent runs.

## Objective

Help the person who **started** a playbook run find and reopen their runs quickly. The default list today mixes all project runs; initiators cannot separate their runs from others’ without scanning opaque user ids.

**Primary user:** signed-in user who initiated one or more playbook runs in the current project.

**Success:** Opening the playbook runs list shows **only their runs** by default; they can switch to **Everyone** to browse the full project list with **starter display names** on each row; reopening a run (expand row, Live canvas, run console) works as today.

## Scope

### Changed behavior

1. **View control** on `PlaybookStatusView`: segmented or toggle control **My runs** | **Everyone** with accessible labels and `data-testid`s for tests/walkthroughs.
2. **Default:** **My runs** when the user opens the playbook runs list, except when `filter=assigned-to-me` is present in the URL (see Assumptions).
3. **My runs:** List includes only runs where `playbook_runs.initiator_user_id` equals the signed-in user’s id.
4. **Everyone:** Same semantics as today’s project-wide list (cap, total, sort, polling).
5. **Initiator display name:** In **Everyone**, each row shows the starter’s **display name** from `app_users` via `getDisplayNamesByIds` (same source as `getRun`). Replace raw oid in the primary “started by” label. In **My runs**, if initiator meta remains visible, show a sensible label (e.g. display name or “You”) — not a bare oid.
6. **API / projection:** Extend `listRuns` and route query parsing to support initiator-scoped queries. Add optional `initiatorName` on list `PlaybookRunSummary` when names are resolved.
7. **Query key / invalidation:** `usePlaybookRuns` query key includes the active list mode so My runs and Everyone do not share stale cache entries.
8. **Total count:** `total` reflects the active mode (my vs everyone) for the same `where` clause as the page query.
9. **Toggle persistence (V1):** **My runs / Everyone** choice is **session-only** (in-memory React state on `PlaybookStatusView`). It is **not** written to URL search params or localStorage. A full page reload returns to default **My runs** (unless `filter=assigned-to-me` applies).

### Unchanged behavior

- Sort: newest first by run start time in both modes.
- Page cap: `limit` clamped to 50; “Showing N of M runs” when `total > runs.length`.
- `filter=assigned-to-me` deep links from Home / notifications: still list runs with pending gates assigned to the user; this filter **overrides** the My runs default until the user clears it.
- Expand row → `usePlaybookRun` detail, gate panel, cancel/retry, SkillRating: unchanged.
- Links to `/playbooks/runs/:runId` (Live canvas): unchanged.
- Omitting initiator filter on API: **Everyone** (backward compatible for `PlaybooksManagePage`, `PlaybookDashboardPage`, and any external caller).
- `PlaybooksManagePage` and `PlaybookDashboardPage` continue project-wide fetches with **no** My runs default.
- Projection still reads only Apex-owned tables (no engine imports); E4 boundary unchanged.
- No search, no status dropdown, no new permissions beyond `playbooks:view`.

### Surfaces in scope

| Surface | Change |
| --- | --- |
| `PlaybookStatusView` | My runs / Everyone control; default My runs; session state; wired to API filter |
| `PlaybookRunList` | Display `initiatorName` (with null fallback) |
| `usePlaybookRuns` | Pass list mode query param |
| `playbookRunProjectionService.listRuns` | Optional initiator user id filter; batch display names for list |
| `GET /api/playbooks/runs` | `filter=initiated-by-me` |
| `PlaybookRunSummary` / `PlaybookRunFilter` types | Extend for mode + `initiatorName` |

### Out of scope (exclusions)

- Free-text or playbook-name **search**.
- **Status** filter dropdown (follow-up).
- Analytics dashboards, Home tiles, My Work cross-module discovery.
- Changing playbook permissions or gate assignment rules.
- **My runs** default on `PlaybooksManagePage` / `PlaybookDashboardPage`.
- Persisting My runs / Everyone in URL or localStorage (deferred past V1).

## Assumptions (resolved)

1. Signed-in user id for filtering matches `playbook_runs.initiator_user_id` (Azure AD oid on run start).
2. **API:** `filter=initiated-by-me` requires auth; unknown `filter` → 400. No `filter` = project-wide **Everyone**.
3. **Client default:** `PlaybookStatusView` requests **My runs** via `filter=initiated-by-me` unless the URL has `filter=assigned-to-me`, which **wins** until cleared (Home / notification deep links).
4. **Other pages:** `PlaybooksManagePage` and `PlaybookDashboardPage` keep project-wide `usePlaybookRuns(project)` with no initiator filter.
5. **List names:** `playbookRunProjectionService` resolves `initiatorName` on list rows using `getDisplayNamesByIds` (batch per page), same pattern as `getRun`.
6. **Missing display name:** Show an explicit fallback (e.g. `Unknown user` or trimmed oid) — never leave “started by” blank.
7. **Toggle state:** Session-only for V1; reload resets to My runs default subject to assumption 3.

## Tech stack

Existing Apex stack: React 18 + TypeScript client, Express + Drizzle + PostgreSQL server, Jest unit/integration tests. No new dependencies.

## Commands

| Purpose | Command |
| --- | --- |
| Build | `npm run build` |
| Unit tests | `npm test` |
| Integration tests | `npm run test:integration` |
| Lint | `npm run lint:check` |
| Dev | `npm run dev` |

**Targeted verification during implementation:**

- `npm test -- playbookStatusRoutes playbookRunProjection PlaybookStatusView usePlaybookRuns`
- `npm run test:integration -- playbook-run-projection`

## Project structure (touch map)

| Area | Paths |
| --- | --- |
| Projection | `src/server/services/playbookRunProjectionService.ts` |
| Routes | `src/server/routes/playbooks.ts` |
| Shared types | `src/shared/types/playbook.ts` |
| Client list / status | `src/client/components/PlaybookStatusView.tsx`, `PlaybookRunList.tsx` |
| Client data | `src/client/hooks/usePlaybookRuns.ts` |
| Tests | `src/server/__tests__/playbookStatusRoutes.test.ts`, `tests/integration/playbook-run-projection.integration.test.ts`, `src/client/components/__tests__/PlaybookStatusView.test.tsx` |
| Spec | `spec/SPEC-playbook-runs-list-my-everyone.md` (this file) |

## Code style

Match surrounding Playbook modules: explicit types in `src/shared/types/playbook.ts`, service functions in `playbookRunProjectionService.ts`, route remains a thin pass-through to projection, CSS modules + `data-testid` on new controls per `PlaybookStatusView` patterns.

## Testing strategy

| Level | What to cover |
| --- | --- |
| **Integration / projection** | Initiator-scoped `listRuns` returns only that user’s runs; `total` matches; newest first; omitting initiator filter unchanged. |
| **Route unit** | `filter=initiated-by-me` uses signed-in user; 401 without session; 400 unknown filter; no filter = project-wide. |
| **Client** | Default fetch uses `initiated-by-me`; toggle to Everyone omits initiator filter; Everyone shows display name; assigned-to-me URL skips My runs default. |
| **Regression** | `assigned-to-me` behavior; expand/detail VT-* fixtures. |

## Boundaries

- **Always:** Run targeted tests before PR; keep projection free of `playbookEngine` imports; preserve cap/total/sort semantics.
- **Ask first:** Changing default API behavior without a filter; renaming `filter=assigned-to-me`; schema migrations (none expected).
- **Never:** Store secrets in client; bypass `playbooks:view`; add permission rules that hide runs the user could already list.

## Success criteria (numbered acceptance criteria)

1. Signed-in user opens playbook runs (`PlaybookStatusView`): list defaults to **My runs** and includes **only** runs they started.
2. User switches to **Everyone**: list includes other users’ runs; each row shows the starter’s **display name** (not only an opaque id).
3. User switches back to **My runs**: list again shows only their runs.
4. Within each mode, runs appear **newest first** by start time.
5. User can expand or navigate into a run from either mode and see step/status detail as before.
6. List **total** count reflects the active mode (my vs everyone) where the API exposes `total`.
7. Automated tests cover API or projection filtering by initiator and at least one client test or integration path for the default **My runs** behavior.

## References

- GitHub #360 (approved body in interactive intake)
- `design-docs/playbook-epic-1-phase-0.plan.md` — TBI-025, PBI-002
- `AGENTS.md` — Playbook Orchestration feature map
