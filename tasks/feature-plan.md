# Implementation Plan: Playbook deep-link loading guard

Source spec: `spec/SPEC-playbook-deeplink-loading-guard.md`

Related issues: [#366](https://github.com/amergis-is/Apex/issues/366), [#367](https://github.com/amergis-is/Apex/issues/367)

## Overview

Authorized users who open Playbook or Skill Library URLs while project permissions are still loading briefly see the global **Page not found** surface (`data-testid="route-not-found"`). The bug is synchronous route gating in `App.tsx`: `canAccessPlaybooks` / `canAccessSkillLibrary` call `can()` before `permissionsLoaded` is true, so `can()` is false and the not-found branch runs. This PR defers access denial until `permissionsLoaded`, `menuConfigReady`, and settled home flags, using the existing `ViewSkeleton` loader—same pattern as MCP Servers, Brainstorm, and Prod Support.

## Affected components and interfaces

| Layer | Path | Change |
| --- | --- | --- |
| Client routing / gating | `src/client/App.tsx` | Extend skeleton condition for `currentView === 'playbooks' \| 'skill-library'` |
| Loading UI | `src/client/components/ViewSkeleton.tsx` | Unchanged (consumed as early return) |
| Access inputs | `useAppShell` → `permissionsLoaded`, `can()` | Unchanged contract |
| Menu | `useProjectMenuConfig` → `menuConfigReady` | Unchanged |
| Flags | `useFeatureFlags` → `homeFlagsLoading` | Already part of Playbooks skeleton branch |
| Child routes | `PlaybookRunConsolePage`, `PlaybookCanvasPage`, hub (`PlaybookStatusView`, `PlaybooksManagePage`, etc.), `ProjectSkillLibraryPage` | Unchanged; reached only after gates pass |
| Route parsing | `currentView` mapping (`/playbooks/*`, `/skill-library`) | Unchanged |
| Tests | `src/client/__tests__/App.playbookDeepLinkRouting.test.tsx` (new) | Regression per #367 |
| Regression | `App.homeAccessRouting.test.tsx`, `App.platformAdminRouting.test.tsx` | Must still pass |

**`canAccessPlaybooks` / `canAccessSkillLibrary` (unchanged rules):** menu includes `playbooks`, plus `playbooks:view` or skills view/manage permissions. They do not need `permissionsLoaded` in their boolean expressions if the skeleton branch runs first.

## Architecture decisions

1. **Minimal diff:** Add `|| !permissionsLoaded` to the existing Playbooks/Skill Library skeleton `if` at ~line 1018. Do not extract a shared helper unless a second identical change forces it (spec boundary).
2. **Loader surface:** Reuse `ViewSkeleton` (fullscreen `ApexLoader`). No new component or `data-testid` on the loader unless tests require a mock stub.
3. **No RBAC API change:** Fix is render-order only; `can()` may return false until fetch completes.
4. **No route-guard `useEffect` change:** Playbooks denial today is the not-found surface; spec excludes new redirect logic unless needed for AC (it is not).
5. **Data / migration / compatibility:** None. Server authorization unchanged. Users without access after load still get `route-not-found`, not an infinite loader.

## Current vs target behavior (reference)

```1018:1034:src/client/App.tsx
  if ((currentView === 'playbooks' || currentView === 'skill-library') && (homeFlagsLoading || !menuConfigReady)) {
    return <ViewSkeleton />;
  }
  // ... mcp-servers / brainstorm / prod-support include !permissionsLoaded ...
  if (currentView === 'not-found' || (currentView === 'playbooks' && !canAccessPlaybooks) || ...
```

**Target:** Playbooks/Skill Library skeleton when `homeFlagsLoading || !menuConfigReady || !permissionsLoaded`; evaluate `!canAccessPlaybooks` / `!canAccessSkillLibrary` only after that.

## Task list index

### Phase 1: Route gating fix
- Task 1: Update Playbooks and Skill Library unresolved-access skeleton in `App.tsx`

### Checkpoint: After Task 1
- Client typecheck; no accidental change to other module gates

### Phase 2: Regression tests (#367)
- Task 2: Add `App.playbookDeepLinkRouting.test.tsx` scaffold and shared mocks
- Task 3: Authorized deep-link race tests (run + definition URLs)
- Task 4: Hub query, Skill Library, and post-load denial cases

### Checkpoint: Complete
- All spec AC; focused Jest + regression files green

## Acceptance criteria mapping

| AC | Verification |
| --- | --- |
| 1 — Run URL, no not-found flash | Task 1 + Task 3 (`/playbooks/runs/:runId`) |
| 2 — Definition deep link | Task 3 (`/playbooks/definitions/:id` and/or `/playbooks/:id`) |
|  3 — Hub query links (`?run=`, `?filter=`) | Task 4 |
| 4 — No access after load → not-found, not infinite loader | Task 4 |
| 5 — Automated regression | Tasks 2–4 |

## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Shared refactor touches other views | Med | Single-line condition change only; run `App.homeAccessRouting` and `App.platformAdminRouting` tests |
| Loader hard to assert in Jest | Low | Mock `ViewSkeleton` with `data-testid="view-skeleton"` in the new test file only |
| Lazy Playbook chunks complicate assertions | Low | Mock page components with stable testids (`playbook-run-console`, `playbook-canvas-page`) |
| False sense of security if `menuConfigReady` true but permissions false | Med | Test case: `isLoading: false` menu + `permissionsLoaded: false` |

## Open questions

None (per spec).

## Focused verification (pre-PR)

```bash
tsc -p tsconfig.client.json
npm test -- src/client/__tests__/App.homeAccessRouting.test.tsx
npm test -- src/client/__tests__/App.platformAdminRouting.test.tsx
npm test -- src/client/__tests__/App.playbookDeepLinkRouting.test.tsx
```

Full client build and lint: CI on PR.
