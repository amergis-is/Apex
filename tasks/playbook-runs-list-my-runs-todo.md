# Task list: Playbook runs list — My runs / Everyone (#363)

Source spec: `spec/SPEC-playbook-runs-list-my-runs.md`

---

## Task 1: Shared types and list options contract

**Description:** Extend shared playbook types so list responses can carry starter display names and the client can pass `initiated-by-me` as a list filter. Define the projection options shape (server module or shared) for mutually exclusive assigned vs initiator filters.

**Acceptance criteria:**

- [ ] `PlaybookRunSummary` includes `initiatorDisplayName: string | null`
- [ ] `PlaybookRunFilter` is `'assigned-to-me' | 'initiated-by-me'` (client hook); Everyone remains `undefined` filter
- [ ] `ListRunsOptions` (or equivalent) documents `assignedToUserId` vs `initiatorUserId` as mutually exclusive

**Verification:**

- [ ] `npm run build` succeeds

**Dependencies:** None

**Files likely touched:**

- `src/shared/types/playbook.ts`
- `src/server/services/playbookRunProjectionService.ts` (options type import/export as needed)

**Estimated scope:** Small (1–2 files)

**Maps to AC:** 4 (type surface)

---

## Task 2: Projection — initiator filter and display names on summaries

**Description:** Extend `listRuns` to filter by `initiator_user_id` when `initiatorUserId` is set. After loading the page of runs, batch-resolve display names with `getDisplayNamesByIds` and attach `initiatorDisplayName` on each summary. Preserve newest-first `desc(startedAt)`, accurate `total`, cap `limit`, and existing assigned-to-me gate path unchanged.

**Acceptance criteria:**

- [ ] Initiator filter returns only runs where `initiator_user_id` matches
- [ ] Unfiltered and assigned-to-me behavior unchanged from current implementation
- [ ] Each summary includes `initiatorDisplayName` when resolvable from `app_users`
- [ ] Sort remains newest first by `startedAt`

**Verification:**

- [ ] `npm run test:integration -- --testPathPattern=playbook-run-projection` (after Task 8 adds cases, or add minimal cases in this task)
- [ ] `npm run build`

**Dependencies:** Task 1

**Files likely touched:**

- `src/server/services/playbookRunProjectionService.ts`

**Estimated scope:** Medium (1 file, focused logic)

**Maps to AC:** 1, 3, 4, 5

---

## Task 3: API route — `filter=initiated-by-me`

**Description:** Update `GET /api/playbooks/runs` to accept `filter=initiated-by-me` (401 without signed-in user, 400 for unknown filter values). Call `listRuns(project, limit, { initiatorUserId })`. Keep `assigned-to-me` and unfiltered branches as today.

**Acceptance criteria:**

- [ ] `filter=initiated-by-me` requires user id or returns 401
- [ ] Unknown `filter` values return 400 with existing error message style
- [ ] `assigned-to-me` still calls projection with gate assignment option only
- [ ] Unfiltered request still calls `listRuns(project, limit)` with no initiator/assigned options

**Verification:**

- [ ] `npm test -- --testPathPattern=playbookStatusRoutes`
- [ ] `npm run build`

**Dependencies:** Task 2

**Files likely touched:**

- `src/server/routes/playbooks.ts`

**Estimated scope:** Small (1 file)

**Maps to AC:** 1, 3, 8 (API side of assigned-to-me preserved)

---

## Task 4: Hook — query key and URL for list scope

**Description:** Extend `usePlaybookRuns` so the third query-key segment distinguishes `undefined` (Everyone), `initiated-by-me`, and `assigned-to-me`. Append `&filter=initiated-by-me` only for My runs.

**Acceptance criteria:**

- [ ] Query key is `['playbook-runs', project, filter]` with correct filter value
- [ ] Fetch URL matches route contract for all three modes
- [ ] Polling behavior unchanged for live runs

**Verification:**

- [ ] `npm run build`
- [ ] Covered by Task 9 client tests

**Dependencies:** Task 1, Task 3

**Files likely touched:**

- `src/client/hooks/usePlaybookRuns.ts`

**Estimated scope:** Small (1 file)

**Maps to AC:** 1, 3

---

## Checkpoint: After Tasks 1–4

- [ ] `npm run build`
- [ ] `npm test -- --testPathPattern=playbookStatusRoutes`
- [ ] Route + types compile; projection callable from route with new options

---

## Task 5: `PlaybookStatusView` — scope toggle, initial mode, empty states

**Description:** When URL is **not** `filter=assigned-to-me`, render **My runs** | **Everyone** control with `data-testid` `playbook-runs-scope-my` and `playbook-runs-scope-everyone`, `aria-pressed` on segments, keyboard operable. On mount, probe initiator `total` via `initiated-by-me&limit=1` then select default scope and bind `usePlaybookRuns`. Update hint copy per active mode. Differentiate empty state: project empty on Everyone vs rare empty My runs with affordance to switch to Everyone. Hide toggle and keep existing header/hint for `assigned-to-me`.

**Acceptance criteria:**

- [ ] No scope control when `?filter=assigned-to-me`
- [ ] Initial **My runs** when initiator `total > 0`; initial **Everyone** when `total === 0`
- [ ] Manual toggle switches fetch filter and hint copy
- [ ] Empty states match spec (project empty vs switch-to-Everyone)
- [ ] Accessibility: `aria-pressed`, focus-visible on segments

**Verification:**

- [ ] `npm test -- --testPathPattern=PlaybookStatusView`
- [ ] Manual: `npm run dev` → `/playbooks?view=runs` and `/playbooks?filter=assigned-to-me`

**Dependencies:** Task 4

**Files likely touched:**

- `src/client/components/PlaybookStatusView.tsx`
- `src/client/components/PlaybookStatusView.module.css`

**Estimated scope:** Medium (2 files)

**Maps to AC:** 1, 2, 3, 7, 8

---

## Task 6: `PlaybookRunList` — starter display name on row meta

**Description:** Replace raw `initiatorUserId` in the row meta line with `initiatorDisplayName` when set; otherwise show `initiatorUserId` (same fallback spirit as today).

**Acceptance criteria:**

- [ ] Row meta shows resolvable display name in both Everyone and My runs modes
- [ ] Missing name shows initiator id

**Verification:**

- [ ] `npm test` for row tests if added; else Task 9
- [ ] `npm run build`

**Dependencies:** Task 1 (type on summary data from API)

**Files likely touched:**

- `src/client/components/PlaybookRunList.tsx`

**Estimated scope:** Small (1 file)

**Maps to AC:** 4

---

## Checkpoint: After Tasks 5–6

- [ ] End-to-end manual flow on `/playbooks?view=runs` for both user profiles
- [ ] `assigned-to-me` link still shows gate list without scope toggle

---

## Task 7: Route unit tests for new filter

**Description:** Extend `playbookStatusRoutes.test.ts`: `initiated-by-me` calls projection with initiator id; 401 without user; 400 unknown filter; regression tests for unfiltered list and `assigned-to-me` call shape; VT-10 body still equals projection mock.

**Acceptance criteria:**

- [ ] New filter branches covered
- [ ] Existing VT-04 / VT-10 cases remain green

**Verification:**

- [ ] `npm test -- --testPathPattern=playbookStatusRoutes`

**Dependencies:** Task 3

**Files likely touched:**

- `src/server/__tests__/playbookStatusRoutes.test.ts`

**Estimated scope:** Small (1 file)

**Maps to AC:** 1, 3, 8

---

## Task 8: Projection integration — initiator filter (optional but recommended)

**Description:** Add integration cases in `playbook-run-projection.integration.test.ts`: seed runs for two initiators; `listRuns` with `initiatorUserId` returns subset and correct `total`; display name populated when `app_users` has display_name.

**Acceptance criteria:**

- [ ] Initiator-filtered list exclusive to that user's runs
- [ ] Sort and total behavior preserved

**Verification:**

- [ ] `npm run test:integration -- --testPathPattern=playbook-run-projection`

**Dependencies:** Task 2

**Files likely touched:**

- `tests/integration/playbook-run-projection.integration.test.ts`

**Estimated scope:** Medium (1 file)

**Maps to AC:** 1, 5

---

## Task 9: Client tests — scope UX and display name

**Description:** Extend `PlaybookStatusView.test.tsx` (stub `fetch` by URL): initial Everyone when initiator total 0; initial My runs when total > 0; toggle behavior; no toggle with `filter=assigned-to-me` in router initial entry; expand regression smoke if needed. Add or extend tests for row display name (in `PlaybookRunList` test file or `PlaybookStatusView` with list rendered).

**Acceptance criteria:**

- [ ] Client tests cover AC 1, 2, 3, 4, 8
- [ ] Existing VT-01, VT-03, etc. remain green

**Verification:**

- [ ] `npm test -- --testPathPattern=PlaybookStatusView`

**Dependencies:** Tasks 5, 6

**Files likely touched:**

- `src/client/components/__tests__/PlaybookStatusView.test.tsx`
- Optionally new `src/client/components/__tests__/PlaybookRunList.test.tsx`

**Estimated scope:** Medium (1–2 files)

**Maps to AC:** 1, 2, 3, 4, 6 (regression), 7, 8

---

## Checkpoint: Complete

- [ ] `npm run build`
- [ ] `npm test`
- [ ] `npm run test:integration -- --testPathPattern=playbook-run-projection`
- [ ] `npm run lint:eslint` and `npm run lint`
- [ ] Acceptance criteria 1–8 satisfied
- [ ] Ready for PR review against #363

---

## E2E (non-blocking V1)

- Extend `tests/e2e/specs/playbooks-status.spec.ts` when Playwright seed is available — not a gate for V1 if Jest coverage is strong (per spec).
