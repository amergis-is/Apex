# Spec Delta: Stale Playbook template update banner after delete and reinstall

Status: proposed

## Related work

- GitHub issue: [#375 — Fix stale 'Template update' banner after a Playbook is deleted and reinstalled](https://github.com/amergis-is/Apex/issues/375)

## Shipped baseline (unchanged intent)

- Design reference: [design-docs/playbook-product-expansion-part-2.plan.md](../design-docs/playbook-product-expansion-part-2.plan.md) — template catalog, `installState` (`not-installed`, `draft-only`, `published`, `update-available`), install flow, and **Template update** banner on dashboard and edit pages when the server reports `update-available`.
- Banner component: `src/client/components/PlaybookTemplateUpdateBanner.tsx` — uses `usePlaybookTemplate` (`queryKey`: `['playbook-template', project, templateKey]`) and shows when `installState === 'update-available'`.
- Update rule: server logic in `src/server/services/playbookTemplateService.ts` (`installStateFor`) — **not in scope to change**.
- Default query `staleTime`: 30s (`src/client/main.tsx`).

## Objective

Stop the **Template update** banner from appearing on a newly installed Playbook copy when that copy already matches the current template version, including immediately after delete and reinstall within the stale window and without a full page reload. Keep **Browse templates** and legitimate update prompts correct.

## Current behavior

| Event | Template list (`playbook-templates`) | Single template (`playbook-template`) | User-visible bug |
| --- | --- | --- | --- |
| Install template (`useInstallPlaybookTemplate`) | Invalidated | **Not** cleared or invalidated | Stale `update-available` can remain for 30s; banner shows wrong versions until reload. |
| Delete definition (`useDeletePlaybookDefinition`) | **Not** refreshed | **Not** cleared | Gallery can show wrong install state; prior single-template cache can survive. |
| Apply to draft (`useApplyPlaybookTemplate`) | Invalidated | Invalidated | Works today; must stay working. |

## New behavior

| Event | Required client cache action |
| --- | --- |
| Successful install | **Remove** cached data for `['playbook-template', project, templateKey]` (install mutation knows `templateKey`). Continue to invalidate `['playbook-templates', project]` and the playbook definitions list as today. Do not rely on invalidation alone for the single-template query — stale `update-available` must not render while a refetch is in flight. |
| Successful delete | **Remove** cached single-template data for the deleted definition’s `templateKey` when present (read from definition detail cache or mutation input before the detail entry is dropped). **Invalidate** `['playbook-templates', project]` so **Browse templates** shows the template as not installed without reload. Keep existing definition-, run-, and runnable-version invalidations. |
| Apply to draft | **Unchanged** — keep current invalidation of definition detail, `playbook-template`, and `playbook-templates`. |
| True version lag | **Unchanged** — installed copy older than catalog still shows the banner with correct catalog and copy version numbers. |

## Scope

- `src/client/hooks/usePlaybookTemplates.ts` — `useInstallPlaybookTemplate` success handler.
- `src/client/hooks/usePlaybookDefinitions.ts` — `useDeletePlaybookDefinition` success handler.
- New focused tests: `src/client/hooks/__tests__/usePlaybookTemplates.test.tsx` (and extend delete coverage in `usePlaybookDefinitions.test.tsx` only if delete cache behavior is implemented solely in that hook).
- Follow existing patterns for `removeQueries` (e.g. `src/client/hooks/useAdrs.ts`, `useDesignModules.ts`).

## Exclusions

- No server, database, or template JSON changes.
- No visual or copy changes to the banner or gallery.
- No change to when the server sets `installState` to `update-available`.
- No new E2E or Playwright coverage in this change (hook/unit tests only).

## Assumptions

1. TanStack Query `removeQueries({ queryKey: ['playbook-template', project, templateKey] })` (or the project-level prefix where appropriate) drops entries so `usePlaybookTemplate` does not serve stale `update-available` data during refetch.
2. On delete, `templateKey` is available from the definition detail query cache for `definitionId` at mutation time, or the dashboard passes it into the mutation so the correct single-template cache key can be removed.
3. `useApplyPlaybookTemplate` invalidation remains sufficient for removing the banner after **Apply to draft**; this delta does not require switching apply to `removeQueries`.
4. PR CI runs full lint, build, and test suites; local work uses focused checks below.

## Commands (focused verification)

```bash
npx tsc -p tsconfig.client.json --noEmit
npx jest src/client/hooks/__tests__/usePlaybookTemplates.test.tsx
npx jest src/client/hooks/__tests__/usePlaybookDefinitions.test.tsx
```

## Test strategy

- **Framework:** Jest + React Testing Library `renderHook`, same as `usePlaybookDefinitions.test.tsx`.
- **Harness:** `QueryClient` with `retry: false`; use `gcTime` and mounted observers as needed so seeded `setQueryData` survives through the mutation under test (note: existing `setup()` uses `gcTime: 0`).
- **Install test:** Seed `['playbook-template', project, templateKey]` with `installState: 'update-available'`. Mock successful install POST. Assert `removeQueries` (or equivalent) clears that key and template list invalidation still runs. Assert cached `update-available` payload is gone after success (not only `invalidateQueries`).
- **Delete test:** Seed single-template cache and mock successful DELETE. Assert single-template cache removal for the affected `templateKey` and `invalidateQueries` for `['playbook-templates', project]`.
- **Regression:** Do not assert changes to `useApplyPlaybookTemplate` unless a test proves apply still invalidates as before.
- **Manual (acceptance):** Delete copy on older template version, reinstall same template within 30s — dashboard and edit page never show the banner; browse gallery shows correct install state after delete.

## Boundaries

- **Always:** Match hook invalidation/remove patterns used elsewhere in `src/client/hooks`; keep mutations project-scoped.
- **Ask first:** Changing default global `staleTime`, server APIs, or banner visibility rules.
- **Never:** Commit secrets; weaken existing definition-list invalidation on delete.

## Acceptance criteria

1. After delete of a copy on an older template version, installing the same template again within 30 seconds yields a dashboard that never shows the **Template update** banner (including no brief flash), with no page reload.
2. The edit page for that new copy never shows the banner under the same scenario.
3. After a successful delete, **Browse templates** shows the template as not installed without a reload.
4. An installed copy that is still older than the current catalog template version continues to show the banner with the correct catalog version and copy version numbers.
5. **Apply to draft** still removes the banner after a successful update (behavior unchanged from today).
6. Automated test: with cached `update-available` single-template data, successful install removes that cached data (not merely marks it stale).
7. Automated test: successful delete removes the prior single-template cached data for the affected template and refreshes the template list query.

## Out of scope (deferred)

- Proactive cache clearing on other playbook mutations (publish, share-as-template, etc.) unless a separate defect is filed.
- Broad `removeQueries` on every navigation event.

## Open questions

None — implement per rows in **New behavior** and run-note decision to prefer cache removal over invalidation alone for install/delete single-template queries.