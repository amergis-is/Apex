# Spec: Playbook runs list — My runs / Everyone toggle and starter name — V1

Status: proposed

## Filed issues

- Primary: [#363 — Playbook runs list: My runs / Everyone toggle and starter name](https://github.com/amergis-is/Apex/issues/363)

## Relation to existing documentation (delta)

This work extends the shipped Playbook **runs list** from Epic 1 Phase 0. It does not replace the epic plan.

| Document                                              | Role                                                                   |
| ----------------------------------------------------- | ---------------------------------------------------------------------- |
| `design-docs/playbook-epic-1-phase-0.plan.md`         | Original status-view intent: projection-only reads, durable run status |
| `design-docs/playbooks-part-4.md`                     | Route split: flat list at `/playbooks?view=runs` vs run console        |
| `src/client/components/PlaybookStatusView.tsx`        | Runs list shell (loading, empty, assigned-to-me mode)                  |
| `src/client/components/PlaybookRunList.tsx`           | Expandable rows; detail fetched on expand                              |
| `src/server/services/playbookRunProjectionService.ts` | `listRuns` / `getRun`; newest-first sort                               |
| `src/server/routes/playbooks.ts`                      | `GET /api/playbooks/runs`                                              |

### Unchanged behavior

- Plain `/playbooks` remains the playbook **catalog** (`PlaybooksManagePage`). Users open the runs list via `/playbooks?view=runs` (e.g. **All runs** link) or deep links with `?run=`.
- `?filter=assigned-to-me` (and optional `&run=`) keeps **today’s** UX: header copy for pending gates assigned to the user, **no** My/Everyone toggle, list from gate assignment (not initiator). Links from notifications and Home stay valid.
- Permission gate remains `playbooks:view`, project-scoped.
- List sort remains **newest first** by `startedAt`.
- Page cap remains **50** runs per request with accurate `total` when over cap.
- Row expand still loads run **detail** from the projection; step list, gate review panel, run actions, and skill rating behavior stay as today.
- Reads still go only through `playbookRunProjectionService` (no engine tables on the route).

### Changed behavior

- On the runs list when **not** in `assigned-to-me` mode: add **My runs** / **Everyone** control.
- **Default mode:** **My runs** when the user has at least one run as initiator in the project; **Everyone** when they have **none** (avoids an empty My runs list on first open).
- **My runs** returns only runs where `initiator_user_id` equals the signed-in user.
- **Everyone** returns all runs in the project (same as today’s unfiltered list for a viewer).
- Each run row shows the **starter display name** (resolved from `initiator_user_id`) in both modes.
- Users who **have** initiated runs can still switch modes; **My runs** may show an empty list only if they manually select it after filtering (e.g. edge cases), with copy to switch to **Everyone**.

## Objective

Run starters need to find and reopen their own past Playbook runs without scanning a full project list. The runs list should prefer **my** runs when they exist, show **who started** each run, and open on **Everyone** when the user has not started any runs so they are not greeted by an empty list.

**Users:** Anyone with `playbooks:view` on the project.

**Success:** Acceptance criteria 1–7 below pass in manual and automated checks.

## Scope

1. **UI** — On `PlaybookStatusView`, when `filter` is not `assigned-to-me`:
   - Segmented or equivalent control: **My runs** | **Everyone**.
   - **Initial mode:** **Everyone** if the user has zero runs as initiator in the project; otherwise **My runs**. No persistence across sessions required.
   - Update hint copy so it reflects the active mode.
2. **API** — Extend `GET /api/playbooks/runs` with an initiator filter (see Assumptions) without breaking `filter=assigned-to-me`.
3. **Projection** — Filter by initiator in `listRuns` when requested; include **initiator display name** on each `PlaybookRunSummary` in list responses (batch resolve via existing `getDisplayNamesByIds` pattern used in `getRun`). Initiator-filtered `total` drives the initial-mode decision.
4. **List row** — `PlaybookRunList` shows starter **display name**; if name is missing in `app_users`, show the initiator id (same fallback spirit as today’s OID in meta).
5. **Empty states** — Project with no runs: empty state on **Everyone**. User with initiated runs who views **My runs** and sees no rows (rare): distinct copy with affordance to switch to **Everyone**.
6. **Accessibility** — Toggle is keyboard operable; selected mode exposed to assistive tech (e.g. `aria-pressed` on segments).

## Exclusions

- Full-text or keyword search across runs or step outputs.
- Status filter (running / completed / failed).
- Changes to playbook definitions, canvas authoring, starting runs, approval gate rules, notifications content, or ADO integration.
- Persisting My/Everyone choice in localStorage/session (optional later; not required).
- Changing `/playbooks` catalog routing or replacing `filter=assigned-to-me` semantics.
- Showing My/Everyone on the assigned-to-me deep-link view.

## Assumptions

1. **Runs list URL** — Acceptance tests use `/playbooks?view=runs` (not plain `/playbooks`), per product decision **1B**.
2. **Assigned-to-me** — Deep links with `?filter=assigned-to-me` keep current behavior with **no** My/Everyone control, per decision **2A**.
3. **Initiator filter query** — New value `filter=initiated-by-me` on `GET /api/playbooks/runs` (mutually exclusive with `assigned-to-me`). Absent filter (Everyone) keeps current `listRuns(project, limit)` behavior. Client passes `initiated-by-me` for My runs.
4. **Auth** — `initiated-by-me` requires a signed-in user id; otherwise **401** (same as `assigned-to-me`).
5. **Display names** — Resolved from `app_users.display_name` via `getDisplayNamesByIds`; list field e.g. `initiatorDisplayName: string | null` on `PlaybookRunSummary`.
6. **Initial mode** — Use initiator-filtered `total` (or equivalent) to decide: `total === 0` for initiator ⇒ open **Everyone** selected; else open **My runs** selected. A brief loading state before mode is chosen is acceptable; avoid sticking on empty My runs after load completes.
7. **Client stack** — React 18, TanStack Query, existing `usePlaybookRuns` hook extended with a third query-key dimension for list scope.

## Tech stack

- Frontend: React 18, TypeScript, TanStack Query, CSS modules (`PlaybookStatusView.module.css`).
- Backend: Express, Drizzle ORM, PostgreSQL (`playbook_runs.initiator_user_id`).
- Types: `src/shared/types/playbook.ts`.

## Commands

```bash
npm run build
npm test
npm run test:integration -- --testPathPattern=playbook-run-projection
npm run lint:eslint
npm run lint
```

Manual: `npm run dev` → sign in as a user with `playbooks:view` → `/playbooks?view=runs`.

## Project structure (touch points)

| Area         | Files (expected)                                                                                                                                                                        |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared types | `src/shared/types/playbook.ts`                                                                                                                                                          |
| Projection   | `src/server/services/playbookRunProjectionService.ts`                                                                                                                                   |
| API          | `src/server/routes/playbooks.ts`                                                                                                                                                        |
| Hook         | `src/client/hooks/usePlaybookRuns.ts`                                                                                                                                                   |
| View         | `src/client/components/PlaybookStatusView.tsx`                                                                                                                                          |
| Rows         | `src/client/components/PlaybookRunList.tsx`                                                                                                                                             |
| Tests        | `src/server/__tests__/playbookStatusRoutes.test.ts`, `src/client/components/__tests__/PlaybookStatusView.test.tsx`, `PlaybookRunList` tests if added, projection unit/integration tests |

## Code style

Match surrounding Playbook UI: `data-testid` on new controls (`playbook-runs-scope-my`, `playbook-runs-scope-everyone`, or equivalent), CSS module classes from `PlaybookStatusView.module.css`, short STE-style copy in hints and empty states. Server: keep route as pass-through to projection (VT-10 pattern).

## Testing strategy

| Level           | What to cover                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Unit (Jest)** | Route: `filter=initiated-by-me` calls projection with initiator id; rejects unknown filters; `assigned-to-me` unchanged; 401 without user. Projection: initiator filter restricts rows and total; display names on summaries; sort still `desc(startedAt)`. Client: initial **Everyone** when initiator total is 0; initial **My runs** when total > 0; manual toggle; no toggle when URL has `assigned-to-me`; row shows display name. |
| **Integration** | Optional: seed two users’ runs; list with `initiated-by-me` returns only initiator’s runs.                                                                                                                                                                                                                                                                                                                                              |
| **E2E**         | Extend `tests/e2e/specs/playbooks-status.spec.ts` when Playwright seed is available; not blocking for V1 if Jest coverage is strong.                                                                                                                                                                                                                                                                                                    |

Regression: existing `PlaybookStatusView` and `playbookStatusRoutes` tests for unfiltered list and assigned-to-me must stay green.

## Boundaries

- **Always:** Run `npm test` for touched areas; keep list/detail read path on projection only; preserve `assigned-to-me` behavior and URLs.
- **Ask first:** New npm dependencies; RBAC permission key changes; DB migrations (none expected).
- **Never:** Query playbook engine tables from the list route; break `playbookAssignedToMeHref` / notification links; show other projects’ runs.

## Acceptance criteria

1. A user with `playbooks:view` who has **at least one** initiated run in the project opens **`/playbooks?view=runs`** with **My runs** selected and sees only their runs.
2. A user with `playbooks:view` who has **no** initiated runs opens **`/playbooks?view=runs`** with **Everyone** selected (not an empty **My runs** list).
3. Switching to **Everyone** shows all project runs the API returns for that user under `playbooks:view`; switching to **My runs** restores the initiator-filtered list when they have initiated runs.
4. Each run row displays the **starter display name** when resolvable (in both modes), not only the raw initiator id.
5. Runs are ordered **newest first** by start time in both modes.
6. Expanding any visible run still shows step status and outputs as before; no regression in run detail, gate panel, or actions.
7. A user with no initiated runs on **Everyone** sees others’ runs when present, or the project empty state when the project has no runs.
8. Opening **`/playbooks?filter=assigned-to-me`** shows the assigned-gate list and header as before, **without** the My/Everyone control (decision **2A**).

## Out of scope (deferred)

- Remember last selected mode across sessions.
- Status chips or search on the runs list.
- Starter avatar on rows.

## Open questions

None. Resolved: routing **1B**, assigned-to-me **2A**, initial **Everyone** when user has no initiated runs.
