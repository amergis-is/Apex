# Implementation Plan: Home to-dos (Agent Home) — V1

Source spec: `spec/SPEC-home-todos.md`

Tracked issues: [#351](https://github.com/amergis-is/Apex/issues/351) (primary), [#352](https://github.com/amergis-is/Apex/issues/352) (backend), [#353](https://github.com/amergis-is/Apex/issues/353) (UI)

## Overview

Deliver a per-user, per-project scratch to-do list on Agent Home Chat landing. Data lives in PostgreSQL (`home_todos`). The API is project-scoped and owner-filtered. The **My to-dos** card is feature-flagged (`home-todos`) with super-admin pilot bypass on server and client.

Implementation follows a vertical slice: migration → schema/types → service → routes → client hook → card → Chat landing integration → tests.

## Affected components

| Layer | Files / areas |
|-------|----------------|
| Database | `migrations/20261228120000_home_todos.sql`, `migrations/20261228120100_seed_home_todos_flag.sql`, `src/server/db/schema.ts` |
| Shared contracts | `src/shared/types/homeTodos.ts`, `src/shared/types/featureFlags.ts` |
| Server | `src/server/services/homeTodosService.ts`, `src/server/routes/homeTodos.ts`, `src/server/routes/homeTodosRoute.ts`, `src/server/routes/api.ts` |
| Client | `src/client/hooks/useHomeTodos.ts`, `src/client/components/HomeTodosCard.tsx`, `HomeTodosCard.module.css`, `src/client/components/ChatAgentPanel.tsx` |
| Tests | `src/server/__tests__/homeTodos*.test.ts`, hook/component tests, `tests/integration/home-todos-*.ts`, `tests/e2e/specs/home-todos.spec.ts`, E2E seed in `e2eSetup.ts` / `tests/e2e/data/seed.ts` |

## Architecture decisions

1. **PostgreSQL persistence** — Todos survive deploys and multi-instance App Service; no filesystem or browser-only storage.
2. **Scope `(user_id, project)`** — Matches Agent Home's active project; switching projects switches lists without mixing data.
3. **Owner enforcement in service** — All queries include `user_id` and `project`; cross-user access returns `NOT_FOUND` (no existence leak).
4. **Drizzle + node-pg-migrate** — Table definition mirrored in `schema.ts`; queries use `db` from `drizzle.ts` per project conventions.
5. **50 incomplete cap** — Prevents unbounded growth; only incomplete rows count toward the limit; completed rows do not.
6. **Order by `created_at DESC`** — V1 avoids sort-order columns and drag-and-drop; newest tasks appear first.
7. **Title rules** — Trim whitespace; reject empty; max length 200; DB check for non-blank after trim.
8. **Feature flag `home-todos`** — Seeded disabled; server returns 404 when off (non–super-admin); client hides card unless flag or super admin.
9. **Super-admin pilot bypass** — Matches other pilot features: platform admins can exercise UI/API before flag rollout.
10. **TanStack Query on client** — List query key `['home-todos', project]`; mutations invalidate after success (no optimistic UI required for V1).
11. **CSS Modules + design tokens** — Card styling co-located; uses `var(--bg-secondary)`, `--border-color`, `--accent-color` for theme compatibility.

## Interfaces

### HTTP (see spec)

Mount: `router.use('/projects/:projectId/home-todos', homeTodosRouter)` in `src/server/routes/api.ts`.

### TypeScript (shared)

- `HomeTodo`, `CreateHomeTodoInput`, `PatchHomeTodoInput`, `HomeTodosListResponse`, `ClearHomeTodosCompletedResponse`
- `HomeTodosError` with codes `VALIDATION` | `NOT_FOUND` | `LIMIT_REACHED`
- Constants: `HOME_TODO_TITLE_MAX_LENGTH`, `HOME_TODOS_MAX_INCOMPLETE`, `HOME_TODOS_LIMIT_MESSAGE`

### Service exports

`listHomeTodos`, `createHomeTodo`, `patchHomeTodo`, `deleteHomeTodo`, `clearCompletedHomeTodos`, `normalizeHomeTodoTitle` (testable).

## Migration and compatibility

- **Up:** Create `home_todos` + index; seed `feature_flags` row for `home-todos` with `ON CONFLICT DO NOTHING`.
- **Down:** Drop table/index; flag down migration is no-op (standard for flag seeds).
- **Compatibility:** New table only; no changes to existing chat or work-item tables.
- **Deploy order:** Run migrations before app code that reads the table ships.

## Task phases

### Phase 1 — Backend foundation (Tasks 1–8)

Migrations, Drizzle schema, shared types, flag constant, service, routes, API mount.

**Checkpoint:** Service and route unit tests pass.

### Phase 2 — Client slice (Tasks 9–12)

Hook, card UI, ChatAgentPanel landing integration with flag gating.

**Checkpoint:** Component and hook tests pass; manual smoke on `/home`.

### Phase 3 — Verification (Task 13)

Integration tests, Playwright E2E, E2E flag seed, full `npm test`, `lint:check`, `build`.

**Checkpoint:** All spec success criteria mapped and green in CI.

## Risks and mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Flag off in prod hides feature | Low | Seed disabled; document Platform Admin enablement |
| Cross-user ID enumeration | Med | Owner filter + 404 on foreign ids |
| Cap frustrates power users | Low | 50 incomplete is spec'd; clear message on 409 |
| E2E flake on flag | Med | Dedicated seed endpoint + client flag mock in spec |

## Acceptance mapping

| Spec success criterion | Verification |
|------------------------|--------------|
| 1 — Card visible when flag on | E2E `home-todos.spec.ts`, ChatAgentPanel integration |
| 2 — CRUD + reload | E2E persistence step; integration persistence tests |
| 3 — Cross-user isolation | Integration `patch` denied; route tests |
| 4 — Project isolation | Integration per-user/per-project list tests |
| 5 — Flag off | Route 404; E2E card count 0 |
| 6 — Automated coverage | Jest + integration suites listed in spec |
| 7 — Cap 50 | `homeTodosService.test.ts`, route 409 test |
| 8 — Order + a11y | Integration order test; component testids + manual keyboard check |

## Open questions

- None blocking implementation; post-merge flag targeting is operational, not code.