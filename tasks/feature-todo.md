# Task list: Playbook deep-link loading guard

Source spec: `spec/SPEC-playbook-deeplink-loading-guard.md` · Issues: #366, #367

---

## Task 1: Defer Playbooks / Skill Library not-found until permissions load

**Description:** In `src/client/App.tsx`, extend the early return that renders `ViewSkeleton` for `currentView === 'playbooks'` and `currentView === 'skill-library'` so it also runs when `!permissionsLoaded`. Match the condition used for `mcp-servers`, `brainstorm`, and `prod-support` on the following lines. Do not change `canAccessPlaybooks`, `canAccessSkillLibrary`, or the not-found branch logic beyond relying on the new ordering.

**Acceptance criteria:**
- [ ] Skeleton runs when `permissionsLoaded` is false and path is any `/playbooks/*` or `/skill-library` route (same `currentView` mapping as today).
- [ ] Skeleton still runs when `homeFlagsLoading` or `!menuConfigReady` (unchanged).
- [ ] After `permissionsLoaded` is true, authorized users pass through to Playbook child views; unauthorized users still hit `route-not-found`.

**Verification:**
- [ ] `tsc -p tsconfig.client.json`
- [ ] Manual reasoning: with `permissionsLoaded: false`, `can('playbooks:view')` false must not reach the not-found `if` before skeleton.

**Dependencies:** None

**Files likely touched:**
- `src/client/App.tsx`

**Estimated scope:** XS (1 file, ~1 line)

**Maps to AC:** 1, 2, 3, 4 (behavior foundation)

---

## Checkpoint: After Task 1

- [ ] `tsc -p tsconfig.client.json` passes
- [ ] Diff limited to Playbooks/Skill Library skeleton condition (no unintended edits to other module gates)

---

## Task 2: Add Playbook deep-link routing test module

**Description:** Create `src/client/__tests__/App.playbookDeepLinkRouting.test.tsx`. Copy the mock setup pattern from `App.homeAccessRouting.test.tsx`: `useAppShell`, `useProjectMenuConfig`, `useFeatureFlags`, `MemoryRouter`, location probe, and minimal mocks for heavy children (`GuidedWalkthroughHost`, DnD, etc.). Mock lazy Playbook pages (`PlaybookRunConsolePage`, `PlaybookCanvasPage`, `PlaybookStatusView` or hub stub) and optionally `ViewSkeleton` with `data-testid="view-skeleton"` for loader assertions.

**Acceptance criteria:**
- [ ] File exists and runs under Jest without loading real Playbook data hooks.
- [ ] `makeAppShell` helper supports toggling `permissionsLoaded` and `can()` for `playbooks:view` / skills permissions.
- [ ] Default menu mock: `enabledViews` includes `playbooks`, `isLoading: false`.
- [ ] Default flags mock: `isLoading: false` (home flags settled).

**Verification:**
- [ ] `npm test -- src/client/__tests__/App.playbookDeepLinkRouting.test.tsx` (skeleton passes or pending tests listed)

**Dependencies:** Task 1 (tests assert post-fix behavior; may be written against expected behavior in same PR)

**Files likely touched:**
- `src/client/__tests__/App.playbookDeepLinkRouting.test.tsx` (new)

**Estimated scope:** S (1 new file)

**Maps to AC:** 5 (infrastructure)

---

## Task 3: Regression — authorized race on run and definition URLs

**Description:** Add tests that reproduce the pre-fix race: render `App` at `/playbooks/runs/{runId}` and `/playbooks/definitions/{definitionId}` (or `/playbooks/{definitionId}` per routing) with `permissionsLoaded: false`, menu ready, flags settled, and `can` returning true once loaded. Assert `route-not-found` is absent while permissions are unresolved; assert loader stub present if mocked. Rerender or remock with `permissionsLoaded: true` and `playbooks:view`; assert Playbook stub mounts (`playbook-run-console` / `playbook-canvas-page` or mocked equivalents).

**Acceptance criteria:**
- [ ] At least one run URL case: no `data-testid="route-not-found"` before permissions resolve; Playbook UI after resolve.
- [ ] At least one definition URL case: same assertions.
- [ ] `route-not-found` never appears in the loading phase for authorized fixture.

**Verification:**
- [ ] `npm test -- src/client/__tests__/App.playbookDeepLinkRouting.test.tsx`

**Dependencies:** Task 2

**Files likely touched:**
- `src/client/__tests__/App.playbookDeepLinkRouting.test.tsx`

**Estimated scope:** S

**Maps to AC:** 1, 2, 5

---

## Task 4: Hub query, Skill Library, and denial after load

**Description:** Add cases for `/playbooks?run={id}` (and optionally `?filter=assigned-to-me`) under authorized + loading permissions. Add `/skill-library` with the same unresolved-access guard (menu `playbooks` + skills permission when loaded). Add denial case: `permissionsLoaded: true`, menu without playbooks or `can` without `playbooks:view`; expect `route-not-found`. Add case that permissions resolve without grant: still not-found, not `view-skeleton` stuck forever.

**Acceptance criteria:**
- [ ] Hub query deep link does not show `route-not-found` while `permissionsLoaded` is false (authorized eventual user).
- [ ] Skill Library path shows skeleton while permissions unresolved; content or denial only after load.
- [ ] Unauthorized user after full load sees `route-not-found`.

**Verification:**
- [ ] `npm test -- src/client/__tests__/App.playbookDeepLinkRouting.test.tsx`
- [ ] `npm test -- src/client/__tests__/App.homeAccessRouting.test.tsx`
- [ ] `npm test -- src/client/__tests__/App.platformAdminRouting.test.tsx`

**Dependencies:** Task 3

**Files likely touched:**
- `src/client/__tests__/App.playbookDeepLinkRouting.test.tsx`

**Estimated scope:** S

**Maps to AC:** 3, 4, 5

---

## Checkpoint: Complete

- [ ] All tasks 1–4 complete
- [ ] Spec AC 1–5 covered by implementation + tests
- [ ] Focused commands from spec pass locally
- [ ] No scope creep: no RBAC schema, notification URLs, e2e, or route-guard `useEffect` changes unless explicitly approved later

---

## Out of scope (do not implement in this PR)

- Playbook permission or menu rule changes
- Inline run fetch error UX or backend authorization
- New Playbook product features
- E2e under `tests/e2e/specs/` unless unit coverage fails AC 5 (spec: optional)
- Removing `route-not-found` from legitimate 404 paths