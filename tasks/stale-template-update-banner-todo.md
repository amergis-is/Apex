# Task list: Stale template update banner (#375)

Spec: `spec/SPEC-stale-template-update-banner.md`

---

## Task 1: Clear single-template cache on successful install

**Description:** Update `useInstallPlaybookTemplate` so `onSuccess` receives `templateKey` from the mutation variables. Call `queryClient.removeQueries({ queryKey: ['playbook-template', project, templateKey] })`. Keep existing invalidations for `['playbook-templates', project]` and `playbookDefinitionKeys.list(project)`. Mirror style of `useDeleteAdr` in `useAdrs.ts` (remove detail-like entry, invalidate list).

**Acceptance criteria:**
- [ ] Successful install removes the exact single-template query entry for the installed `templateKey`
- [ ] Template list and definitions list still invalidate as today
- [ ] `useApplyPlaybookTemplate` is not modified

**Maps to spec AC:** 1, 2, 6 (implementation half)

**Verification:**
- [ ] `npx tsc -p tsconfig.client.json --noEmit`
- [ ] Task 2 tests pass

**Dependencies:** None

**Files likely touched:**
- `src/client/hooks/usePlaybookTemplates.ts`

**Estimated scope:** Small (1 file)

---

## Task 2: Unit tests for install template cache behavior

**Description:** Add `src/client/hooks/__tests__/usePlaybookTemplates.test.tsx`. Use Jest + `renderHook`, `QueryClient` with `retry: false`. Spy on `removeQueries` and `invalidateQueries`. Seed `['playbook-template', project, templateKey]` with a minimal `PlaybookTemplateDetail` where `installState: 'update-available'`. Mock successful install POST. Assert `removeQueries` targets `['playbook-template', project, templateKey]`, list invalidations still run, and `queryClient.getQueryData` for that key is `undefined` after success (not only that invalidate was called). Adjust `gcTime` or keep a mounted `usePlaybookTemplate` hook if seeded data would be collected under `gcTime: 0`.

**Acceptance criteria:**
- [ ] Test fails on current main behavior and passes after Task 1
- [ ] Asserts cache removal, not stale payload retention

**Maps to spec AC:** 6

**Verification:**
- [ ] `npx jest src/client/hooks/__tests__/usePlaybookTemplates.test.tsx`

**Dependencies:** Task 1 (or implement test first red-green with Task 1)

**Files likely touched:**
- `src/client/hooks/__tests__/usePlaybookTemplates.test.tsx` (new)

**Estimated scope:** Small (1 file)

---

## Checkpoint: After Tasks 1–2
- [ ] Install hook change and tests green
- [ ] `npx tsc -p tsconfig.client.json --noEmit`

---

## Task 3: Clear single-template cache and refresh template list on delete

**Description:** In `useDeletePlaybookDefinition` `onSuccess`, before invalidating definition detail: read `templateKey` from `queryClient.getQueryData(playbookDefinitionKeys.detail(project, definitionId))`. If `templateKey` is non-null, `removeQueries({ queryKey: ['playbook-template', project, templateKey] })`. Add `invalidateQueries({ queryKey: ['playbook-templates', project] })` to the existing `Promise.all`. Do not remove or weaken invalidations for definitions list, detail, runs, or runnable versions.

**Acceptance criteria:**
- [ ] Delete success invalidates `['playbook-templates', project]`
- [ ] Delete success removes single-template cache when `templateKey` was on cached detail
- [ ] Existing definition/run/runnable-version invalidations unchanged

**Maps to spec AC:** 3, 7 (implementation half)

**Verification:**
- [ ] `npx tsc -p tsconfig.client.json --noEmit`
- [ ] Task 4 tests pass

**Dependencies:** None (may parallel Task 1–2 after reading patterns)

**Files likely touched:**
- `src/client/hooks/usePlaybookDefinitions.ts`

**Estimated scope:** Small (1 file)

---

## Task 4: Unit tests for delete template cache behavior

**Description:** Extend `src/client/hooks/__tests__/usePlaybookDefinitions.test.tsx`. Import `useDeletePlaybookDefinition`. Seed definition detail cache for `definitionId` with `definition.templateKey` set, and seed `['playbook-template', project, templateKey]` with stale template data. Mock DELETE 204. Assert `removeQueries` for single-template key, `invalidateQueries` for `['playbook-templates', project]`, and preserved invalidations for definitions list/detail/runs/runnable-versions. Assert single-template `getQueryData` is gone after success.

**Acceptance criteria:**
- [ ] Test documents delete cache contract per spec
- [ ] Test fails before Task 3 and passes after

**Maps to spec AC:** 7

**Verification:**
- [ ] `npx jest src/client/hooks/__tests__/usePlaybookDefinitions.test.tsx`

**Dependencies:** Task 3

**Files likely touched:**
- `src/client/hooks/__tests__/usePlaybookDefinitions.test.tsx`

**Estimated scope:** Small (1 file)

---

## Checkpoint: After Tasks 3–4
- [ ] Delete hook change and tests green
- [ ] Both Jest files pass together

---

## Task 5: Final verification and PR notes

**Description:** Run focused client typecheck and both hook test files. In the PR description, note manual acceptance (delete copy on older template version, reinstall within 30s — no banner on dashboard or edit; browse templates shows not installed after delete without reload). State that AC4 and AC5 are satisfied by no code change on server/apply paths. Record checks not run locally (full lint/build if applicable).

**Acceptance criteria:**
- [ ] All automated spec AC (6–7) covered
- [ ] Manual steps documented for AC 1–4 per spec

**Maps to spec AC:** 1–5 (manual 1–4, automated 6–7)

**Verification:**
- [ ] `npx tsc -p tsconfig.client.json --noEmit`
- [ ] `npx jest src/client/hooks/__tests__/usePlaybookTemplates.test.tsx`
- [ ] `npx jest src/client/hooks/__tests__/usePlaybookDefinitions.test.tsx`
- [ ] Manual: delete + reinstall within 30s; browse after delete

**Dependencies:** Tasks 1–4

**Files likely touched:**
- None (verification only)

**Estimated scope:** XS

---

## Checkpoint: Complete
- [ ] Spec acceptance criteria 1–7 addressed (automated + manual as specified)
- [ ] Ready for code review
