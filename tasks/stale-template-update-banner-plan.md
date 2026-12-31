# Implementation Plan: Stale Playbook template update banner (#375)

Source spec: `spec/SPEC-stale-template-update-banner.md`

Related issue: [GitHub #375](https://github.com/amergis-is/Apex/issues/375)

## Overview

Fix a client-side TanStack Query cache bug. After delete and reinstall within the 30s default `staleTime`, `PlaybookTemplateUpdateBanner` can read a cached single-template payload with `installState: 'update-available'` and show the wrong banner. The install mutation does not touch `['playbook-template', project, templateKey]`. The delete mutation does not refresh `['playbook-templates', project]` or clear single-template cache. This change adds targeted `removeQueries` on install and delete, plus template-list invalidation on delete, while leaving server logic and apply-to-draft behavior unchanged.

## Affected components

| Layer | Path | Role |
| --- | --- | --- |
| Banner | `src/client/components/PlaybookTemplateUpdateBanner.tsx` | Renders when `usePlaybookTemplate` data has `installState === 'update-available'` (no edits). |
| Templates hooks | `src/client/hooks/usePlaybookTemplates.ts` | `useInstallPlaybookTemplate`, `useApplyPlaybookTemplate` (apply unchanged), query keys `playbook-templates` / `playbook-template`. |
| Definitions hooks | `src/client/hooks/usePlaybookDefinitions.ts` | `useDeletePlaybookDefinition`, `playbookDefinitionKeys.detail` for cache lookup. |
| Dashboard | `src/client/components/PlaybookDashboardPage.tsx` | Calls `remove.mutateAsync(definitionId)` only; no UI change expected if delete hook reads `templateKey` from detail cache. |
| Global defaults | `src/client/main.tsx` | `staleTime: 30000` (out of scope). |
| Server | `src/server/services/playbookTemplateService.ts` | `installStateFor` (out of scope). |

## Interfaces and data

- **Query keys (unchanged):** `['playbook-templates', project]`, `['playbook-template', project, templateKey]`, `playbookDefinitionKeys.detail(project, definitionId)`.
- **Types (unchanged):** `PlaybookTemplateDetail.installState`, `PlaybookDefinition.templateKey` on definition detail used for delete cache removal.
- **Install mutation input:** `templateKey: string` — available in `onSuccess(_data, templateKey)`.
- **Delete mutation input:** `definitionId: string` only — resolve `templateKey` via `queryClient.getQueryData<PlaybookDefinitionDetail>(playbookDefinitionKeys.detail(project, definitionId))?.definition.templateKey` **before** invalidating the detail query.

## Architecture decisions

1. **Prefer `removeQueries` over invalidation alone** for the single-template key on install and delete. Invalidation can leave cached `update-available` data visible until refetch completes; removal avoids banner flash (spec and `useAdrs.ts` / `useDesignModules.ts` precedent).
2. **Delete: read templateKey from definition detail cache** in the hook rather than changing the mutation API or dashboard caller. `PlaybookDashboardPage` already loads detail before delete.
3. **Apply to draft:** keep existing `invalidateQueries` for `playbook-template` (project prefix) and lists; spec assumes that remains sufficient for AC5.
4. **Delete: add** `invalidateQueries({ queryKey: ['playbook-templates', project] })` while **retaining** all current definition-, run-, and runnable-version invalidations.

## Migration and compatibility

- No database migrations, API contract changes, or shared-type changes.
- Backward compatible: only mutation `onSuccess` cache behavior changes.
- Legitimate `update-available` when the installed copy is older than catalog (AC4) depends on unchanged server `installStateFor` and fresh fetches after cache removal.

## Acceptance criteria mapping

| AC | Delivery |
| --- | --- |
| 1–2 | Install `removeQueries` + tests; manual delete/reinstall within 30s |
| 3 | Delete invalidates `playbook-templates` + test |
| 4 | No server change; regression via existing behavior + manual |
| 5 | No change to `useApplyPlaybookTemplate` |
| 6 | `usePlaybookTemplates.test.tsx` install case |
| 7 | `usePlaybookDefinitions.test.tsx` delete cache case |

## Task list (index)

### Phase 1: Install cache fix
- Task 1: `useInstallPlaybookTemplate` — `removeQueries` on success
- Task 2: New install hook unit tests

### Phase 2: Delete cache fix
- Task 3: `useDeletePlaybookDefinition` — resolve `templateKey`, `removeQueries`, invalidate templates list
- Task 4: Delete hook unit tests

### Phase 3: Verification
- Task 5: Focused typecheck and Jest; manual acceptance notes for PR

### Checkpoint: Complete
- All spec acceptance criteria covered by code and/or manual steps in task list

## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Delete with no seeded detail cache | Low | Skip `removeQueries` when `templateKey` is null or detail missing; list invalidation still fixes browse gallery |
| `gcTime: 0` in test `setup()` drops seeded data | Med | Use non-zero `gcTime` and/or mounted `usePlaybookTemplate` observer when asserting post-mutation cache absence (per spec test strategy) |
| Order: detail invalidated before read | High | Read `templateKey` before any detail invalidation in delete `onSuccess` |

## Open questions

None (per approved spec).

## Focused verification (PR / local)

```bash
npx tsc -p tsconfig.client.json --noEmit
npx jest src/client/hooks/__tests__/usePlaybookTemplates.test.tsx
npx jest src/client/hooks/__tests__/usePlaybookDefinitions.test.tsx
```

Full lint, build, and suite: PR CI (`.github/workflows/pr-tests.yml`).