# Task list: Playbook runs list — My runs, Everyone, initiator names (V1)

Source spec: `spec/SPEC-playbook-runs-list-my-everyone.md` · Issue [#360](https://github.com/amergis-is/Apex/issues/360)

---

## Task 1: Extend shared Playbook list types

**Description:** Add optional `initiatorName` to `PlaybookRunSummary`. Extend `PlaybookRunFilter` to `'assigned-to-me' | 'initiated-by-me'`. Document that omitting filter means project-wide list.

**Acceptance criteria:**
- [ ] `PlaybookRunSummary` includes `initiatorName?: string | null`
- [ ] `PlaybookRunFilter` includes `'initiated-by-me'`
- [ ] Typecheck passes for existing `PlaybookRunDetail` extend

**Verification:**
- [ ] `npm run build`

**Dependencies:** None

**Files likely touched:**
- `src/shared/types/playbook.ts`

**Maps to AC:** 2, 6 (contract for names and totals in API responses)

**Estimated scope:** Small (1 file)

---

## Task 2: Projection — initiator filter, display names, options refactor

**Description:** Change `listRuns(project, limit, assignedToUserId?)` to `listRuns(project, limit, options?: { assignedToUserId?: string; initiatorUserId?: string })`. When `initiatorUserId` is set, constrain `where` with `eq(playbookRuns.initiatorUserId, initiatorUserId)`. Keep assigned-to-me branch unchanged in behavior. After building summaries, batch `getDisplayNamesByIds` and attach `initiatorName` per row. Preserve `desc(startedAt)`, `limit`, and `count()` on the same `where`.

**Acceptance criteria:**
- [ ] Initiator filter returns only matching runs
- [ ] Omitting options returns project-wide list (regression)
- [ ] `total` uses the same `where` as the page query
- [ ] No imports from `playbookEngine`

**Verification:**
- [ ] Task 3 integration tests pass
- [ ] `npm run build`

**Dependencies:** Task 1

**Files likely touched:**
- `src/server/services/playbookRunProjectionService.ts`

**Maps to AC:** 1, 4, 6, 7 (projection side)

**Estimated scope:** Medium (1 file, core logic)

---

## Task 3: Integration tests — initiator-scoped `listRuns`

**Description:** In `playbook-run-projection.integration.test.ts`, seed runs with `USER_OID` and `OTHER_USER_OID` via existing `seedRun({ initiator })`. Assert initiator filter returns subset, correct `total`, and newest-first order. Assert omitting filter still returns all project runs.

**Acceptance criteria:**
- [ ] Filter by initiator returns only that user’s runs
- [ ] `total` matches initiator filter count
- [ ] Unfiltered list behavior unchanged from existing tests

**Verification:**
- [ ] `npm run test:integration -- playbook-run-projection`

**Dependencies:** Task 2

**Files likely touched:**
- `tests/integration/playbook-run-projection.integration.test.ts`

**Maps to AC:** 1, 4, 6, 7

**Estimated scope:** Small (1 file)

---

## Checkpoint: After Tasks 1–3

- [ ] `npm run test:integration -- playbook-run-projection`
- [ ] `npm run build`
- [ ] Projection initiator path verified before route work

---

## Task 4: Route — `filter=initiated-by-me`

**Description:** In `GET /api/playbooks/runs`, allow `filter` values `assigned-to-me` and `initiated-by-me` only. For `initiated-by-me`, require `getUserId(req)` or 401; call `listRuns(project, limit, { initiatorUserId: userId })`. For `assigned-to-me`, call `listRuns(project, limit, { assignedToUserId: userId })`. No filter: `listRuns(project, limit)`.

**Acceptance criteria:**
- [ ] `initiated-by-me` passes signed-in oid to projection
- [ ] Unknown filter still 400
- [ ] No filter still project-wide (two-arg options omitted)

**Verification:**
- [ ] Task 5 tests pass

**Dependencies:** Task 2

**Files likely touched:**
- `src/server/routes/playbooks.ts`

**Maps to AC:** 1, 7 (API side)

**Estimated scope:** Small (1 file)

---

## Task 5: Route unit tests for initiator filter

**Description:** Extend `playbookStatusRoutes.test.ts`: `filter=initiated-by-me` calls projection with initiator option; 401 without user (mock app without user if needed); unknown filter 400; update clamp tests to expect options-object calls where the assigned path uses `{ assignedToUserId }`.

**Acceptance criteria:**
- [ ] Tests cover initiated-by-me, 401, 400, and no-filter project-wide call shape
- [ ] VT-10 verbatim body assertions still pass for unfiltered list

**Verification:**
- [ ] `npm test -- playbookStatusRoutes`

**Dependencies:** Task 4

**Files likely touched:**
- `src/server/__tests__/playbookStatusRoutes.test.ts`

**Maps to AC:** 7

**Estimated scope:** Small (1 file)

---

## Checkpoint: After Tasks 4–5

- [ ] `npm test -- playbookStatusRoutes`
- [ ] API ready for client wiring

---

## Task 6: `usePlaybookRuns` — filter param and query key

**Description:** Accept extended `PlaybookRunFilter`. Append `&filter=` when filter is set. Set `queryKey` to `['playbook-runs', project, filter ?? 'everyone']`. Do not change default call sites on `PlaybooksManagePage` / `PlaybookDashboardPage` (no filter).

**Acceptance criteria:**
- [ ] `initiated-by-me` appears in fetch URL when passed
- [ ] Omitting filter does not add query param
- [ ] Distinct keys for `initiated-by-me` vs `everyone`

**Verification:**
- [ ] `npm test -- usePlaybookRuns` (existing tests still pass)
- [ ] `npm run build`

**Dependencies:** Task 1

**Files likely touched:**
- `src/client/hooks/usePlaybookRuns.ts`

**Maps to AC:** 3, 6 (client cache per mode)

**Estimated scope:** Small (1 file)

---

## Task 7: `PlaybookRunList` — initiator display label

**Description:** Replace raw `initiatorUserId` in meta with a helper: use `initiatorName` when present; fallback `Unknown user` or short oid suffix; when parent passes My-runs mode, show **You**. Add `data-testid` on initiator meta if useful for tests (e.g. `playbook-run-initiator`).

**Acceptance criteria:**
- [ ] Everyone mode shows display name from API when provided
- [ ] Missing name never leaves blank “started by” text
- [ ] My-runs mode shows **You** (or display name per spec)

**Verification:**
- [ ] Covered by Task 9 client tests
- [ ] `npm run build`

**Dependencies:** Task 1

**Files likely touched:**
- `src/client/components/PlaybookRunList.tsx`

**Maps to AC:** 2, 3

**Estimated scope:** Small (1–2 files)

---

## Task 8: `PlaybookStatusView` — My runs / Everyone control

**Description:** Add session state `scope: 'my' | 'everyone'`, default `'my'`. When URL `filter=assigned-to-me`, keep current behavior and **do not** show scope toggle. Otherwise: render accessible segmented control with `data-testid`s (e.g. `playbook-runs-scope-my`, `playbook-runs-scope-everyone`). Wire `usePlaybookRuns(project, scope === 'my' ? 'initiated-by-me' : assignedFilter)`. Pass initiator display mode to `PlaybookRunList`. Style in `PlaybookStatusView.module.css`. Update header hint copy only if needed for My vs Everyone (optional; keep assigned hint unchanged).

**Acceptance criteria:**
- [ ] Default fetch uses `initiated-by-me` when not on assigned URL
- [ ] Everyone omits initiator filter
- [ ] Assigned URL still uses `assigned-to-me` only
- [ ] Toggle not shown during assigned-to-me view
- [ ] Controls have accessible names and test ids

**Verification:**
- [ ] Task 9 tests
- [ ] Manual: toggle switches list without reload

**Dependencies:** Tasks 6, 7

**Files likely touched:**
- `src/client/components/PlaybookStatusView.tsx`
- `src/client/components/PlaybookStatusView.module.css`

**Maps to AC:** 1, 2, 3, 5

**Estimated scope:** Medium (2 files)

---

## Task 9: Client tests — default My runs and toggle behavior

**Description:** Extend `PlaybookStatusView.test.tsx` with `fetch` URL assertions: initial load requests `filter=initiated-by-me` (no assigned URL). Test switching to Everyone drops initiator filter. Test `MemoryRouter` initial entry with `?filter=assigned-to-me` requests assigned filter and does not request `initiated-by-me` on first fetch. Stub list fixtures with `initiatorName` for Everyone display assertion. Keep existing VT-* regression cases green.

**Acceptance criteria:**
- [ ] At least one test proves default My runs API query
- [ ] Toggle to Everyone changes fetch URL
- [ ] Assigned deep link regression preserved

**Verification:**
- [ ] `npm test -- PlaybookStatusView`

**Dependencies:** Task 8

**Files likely touched:**
- `src/client/components/__tests__/PlaybookStatusView.test.tsx`

**Maps to AC:** 1, 2, 3, 7

**Estimated scope:** Medium (1 file)

---

## Task 10: PR verification checkpoint

**Description:** Run full targeted commands from spec. Fix any lint issues in touched files only.

**Acceptance criteria:**
- [ ] All seven numbered spec acceptance criteria met
- [ ] No scope creep (manage/dashboard defaults, search, URL persistence)

**Verification:**
- [ ] `npm run lint:check`
- [ ] `npm run build`
- [ ] `npm test -- playbookStatusRoutes playbookRunProjection PlaybookStatusView usePlaybookRuns`
- [ ] `npm run test:integration -- playbook-run-projection`

**Dependencies:** Tasks 1–9

**Files likely touched:** None (verify only)

**Maps to AC:** 1–7

**Estimated scope:** Small

---

## Checkpoint: Complete

- [ ] All tasks above checked
- [ ] Ready for PR review against `spec/SPEC-playbook-runs-list-my-everyone.md`
- [ ] Closes #360 when merged
