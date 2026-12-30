# Spec Delta: Playbook deep-link loading guard

Status: proposed

## Filed issues

- Primary: [#366 — Stop false "Page not found" flash when opening Playbook links](https://github.com/amergis-is/Apex/issues/366)
- Related: [#367 — Regression tests for Playbook deep-link route gating](https://github.com/amergis-is/Apex/issues/367)

## Original baseline

No prior `spec/SPEC-*.md` covers Playbook client routing. Shipped behavior lives in `src/client/App.tsx` and inherits menu + RBAC patterns from `design-docs/menu-view-rbac.md`. Playbook product context is in `design-docs/playbook-epic-1-phase-0.plan.md` (not a routing contract).

## Objective

Authorized users who open Playbook URLs (notifications, bookmarks, shared links) must not briefly see the global **Page not found** surface (`data-testid="route-not-found"`) while permissions are still loading. Show an existing loading state until access inputs needed for `canAccessPlaybooks` and `canAccessSkillLibrary` have settled, then render Playbooks or show a true denial.

## Scope

- Update synchronous route gating in `src/client/App.tsx` for `currentView === 'playbooks'` and `currentView === 'skill-library'`.
- While access is **unresolved**, render `ViewSkeleton` (same pattern as MCP Servers, Brainstorm, and Prod Support in `App.tsx`) instead of `route-not-found`.
- Treat access as unresolved until all of the following are true:
  - `permissionsLoaded` from `useAppShell`
  - `menuConfigReady` (project menu config loaded, or restricted-user equivalent already used today)
  - `homeFlagsLoading` is false (already required for these views today)
- Cover all Playbook routes mapped to `currentView === 'playbooks'`, including at minimum:
  - `/playbooks/runs/:runId`
  - `/playbooks/definitions/:definitionId` (canvas)
  - `/playbooks/:definitionId`, `/playbooks/:definitionId/edit`, and the main `/playbooks` hub with query params (`?view=runs`, `?filter=…`, `?run=…`)
- Apply the same unresolved-access guard to `/skill-library` (shares menu visibility on `playbooks` and skills permissions).
- Add automated regression tests per [#367](https://github.com/amergis-is/Apex/issues/367): reproduce permissions-not-loaded + Playbooks URL and assert loading state, not `route-not-found`, then Playbooks UI after permissions resolve (at least one run URL and one definition URL).

## Out of scope

- Changing Playbook permissions, menu visibility rules, or notification URL shapes unless required for the loading guard.
- Fixing inline run fetch errors (e.g. "Could not load this run") or backend authorization.
- New Playbook product features.
- Adding Playbook redirect logic to the route-guard `useEffect` unless required to satisfy acceptance criteria (today denial is the not-found surface).

## Assumptions

1. The erroneous flash is `route-not-found` / **Return to projects**, not Playbook run load error UI.
2. `ViewSkeleton` is the correct loading surface (matches MCP Servers / Brainstorm); no new loader component is required.
3. `can()` returns false for all keys until permissions are fetched; the fix is in the render guard order, not RBAC API changes.
4. Authorized test fixtures can use existing Jest patterns in `src/client/__tests__/App.homeAccessRouting.test.tsx` (mock `useAppShell`, `useProjectMenuConfig`, `useFeatureFlags`).
5. E2e Playbook specs under `tests/e2e/specs/` remain optional for AC 5 if unit/component coverage is sufficient.
6. Pull request CI runs full client build and lint; local verification focuses on typecheck and focused tests.

## Current behavior

1. For Playbooks and Skill Library, `App.tsx` returns `ViewSkeleton` only when `homeFlagsLoading || !menuConfigReady`.
2. On the next branch, `App.tsx` renders `route-not-found` when `currentView === 'playbooks' && !canAccessPlaybooks` (or Skill Library equivalent). `canAccessPlaybooks` calls `can('playbooks:view')` without waiting for `permissionsLoaded`.
3. MCP Servers, Brainstorm, and Prod Support already include `!permissionsLoaded` in the skeleton branch before the not-found branch.
4. The route-guard `useEffect` waits for `permissionsLoaded` before redirecting many modules; Playbooks denial is not deferred the same way in the synchronous render path.

## New behavior

1. For Playbooks and Skill Library, return `ViewSkeleton` when `homeFlagsLoading || !menuConfigReady || !permissionsLoaded` (or an equivalent single "access pending" condition).
2. Evaluate `!canAccessPlaybooks` / `!canAccessSkillLibrary` for `route-not-found` only after access is no longer unresolved.
3. Authorized users on deep links see loader → Playbook view with **zero** mount of `data-testid="route-not-found"` during load.
4. Users without access after load still see `route-not-found` (unchanged denial UX), not an infinite loader.

## Unchanged behavior

- Playbook route parsing and child pages (`PlaybookRunConsolePage`, `PlaybookCanvasPage`, hub, edit, Skill Library redirect from `/playbooks/skills`).
- `canAccessPlaybooks` / `canAccessSkillLibrary` rules: menu includes `playbooks`, plus `playbooks:view` or skills view/manage permissions.
- Server-side authorization and API errors.
- Other modules' route gating unless accidentally broken by a shared refactor (must not regress).

## Commands

Focused checks before PR (full build and lint run in CI):

```bash
tsc -p tsconfig.client.json
npm test -- src/client/__tests__/App.homeAccessRouting.test.tsx
npm test -- src/client/__tests__/App.platformAdminRouting.test.tsx
# After adding Playbook deep-link tests:
npm test -- src/client/__tests__/App.playbookDeepLinkRouting.test.tsx
```

Optional smoke (if e2e extended):

```bash
npm run test:e2e:smoke
```

## Test strategy

| Level | What | Where |
| --- | --- | --- |
| Unit / component | Permissions `false` / `permissionsLoaded: false` + menu ready + flags settled + Playbooks path → no `route-not-found`, loader present; then `permissionsLoaded: true` + `playbooks:view` → Playbook shell mounts | New or extended `src/client/__tests__/App.*.test.tsx` ([#367](https://github.com/amergis-is/Apex/issues/367)) |
| Unit / component | Same race for `/playbooks/definitions/:id` or `/playbooks/:id` | Same file |
| Unit / component | User lacks `playbooks:view` after load → `route-not-found` appears | Same file |
| Regression | Existing home / MCP routing tests still pass | `App.homeAccessRouting.test.tsx`, `App.platformAdminRouting.test.tsx` |
| E2e (optional) | Authorized fixture hard-navigate to run URL; assert `route-not-found` count 0 during load | `tests/e2e/specs/` only if unit coverage is insufficient for AC 5 |

## Boundaries

- **Always:** Run focused Jest tests and client typecheck (`tsc -p tsconfig.client.json`) before PR; keep diff limited to route gating and tests unless a shared helper is clearly warranted.
- **Ask first:** New e2e fixtures, CI job changes, RBAC or menu schema changes.
- **Never:** Weaken true denial after permissions load; remove `data-testid="route-not-found"` from real 404 cases.

## Acceptance criteria

1. As a user with `playbooks:view` and Playbooks enabled for the project, hard-navigate or open a new tab to `/playbooks/runs/{validRunId}`: no visible flash of `data-testid="route-not-found"` before the run console renders.
2. Same for a valid definition deep link (`/playbooks/definitions/{definitionId}` or `/playbooks/{definitionId}` per current routing).
3. Same for `/playbooks?run={id}` and assigned-filter query links used from notifications.
4. As a user without Playbook access, after permissions and menu config load, behavior matches today: `route-not-found` or existing redirect — not an endless loader.
5. Automated regression ([#367](https://github.com/amergis-is/Apex/issues/367)): tests reproduce the pre-fix race and assert loading state instead of `route-not-found`, then Playbooks UI after permissions resolve (≥ one run URL and ≥ one definition URL).

## Open questions

None. Proceed to plan after approval.