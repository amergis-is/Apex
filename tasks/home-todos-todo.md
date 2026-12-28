# Task list: Home to-dos (Agent Home) — V1

Source spec: `spec/SPEC-home-todos.md` · Plan: `tasks/home-todos-plan.md`

## Task 1: Migration — `home_todos` table

**Description:** Add SQL migration creating `home_todos` with UUID id, `user_id` FK to `app_users`, `project`, `title`, `completed`, timestamps, blank-title check, and `(user_id, project)` index.

**Acceptance criteria:**

- [ ] `migrations/20261228120000_home_todos.sql` applies cleanly via `npm run migrate:local:up`
- [ ] Down migration drops index and table

**Verification:** Run migration up/down on scratch DB.

**Dependencies:** None

**Files:**

- `migrations/20261228120000_home_todos.sql`

**Estimated scope:** Small

---

## Task 2: Migration — seed `home-todos` feature flag

**Description:** Insert `home-todos` flag row (disabled, active lifecycle) with description for Agent Home card + API.

**Acceptance criteria:**

- [ ] `migrations/20261228120100_seed_home_todos_flag.sql` idempotent on conflict

**Verification:** Integration test `home-todos-flag.integration.test.ts`

**Dependencies:** Task 1 (same release; can run after Task 1 in migrate order)

**Files:**

- `migrations/20261228120100_seed_home_todos_flag.sql`

**Estimated scope:** Small

---

## Task 3: Drizzle schema `homeTodos`

**Description:** Add `pgTable` definition and relations in `schema.ts` matching migration.

**Acceptance criteria:**

- [ ] Columns and check/index match SQL migration
- [ ] `schemaTableWidth` test still passes

**Verification:** `npm test -- src/server/__tests__/schemaTableWidth.test.ts`

**Dependencies:** Task 1

**Files:**

- `src/server/db/schema.ts`

**Estimated scope:** Small

---

## Task 4: Shared types `homeTodos.ts`

**Description:** DTOs, request bodies, error class, title max length, incomplete cap, limit message.

**Acceptance criteria:**

- [ ] Types align with API JSON in spec
- [ ] `HomeTodosError` exposes `code`

**Verification:** Imported by service and routes without type errors (`tsc -p tsconfig.server.json --noEmit`)

**Dependencies:** None

**Files:**

- `src/shared/types/homeTodos.ts`

**Estimated scope:** Small

---

## Task 5: Feature flag constant

**Description:** Export `HOME_TODOS_FLAG = 'home-todos'` from shared feature flags for client/server imports.

**Acceptance criteria:**

- [ ] Constant used by routes and `ChatAgentPanel`

**Verification:** Grep / compile

**Dependencies:** Task 2

**Files:**

- `src/shared/types/featureFlags.ts`

**Estimated scope:** XS

---

## Task 6: `homeTodosService`

**Description:** Implement list/create/patch/delete/clear with owner scope, title validation, incomplete count cap, newest-first list.

**Acceptance criteria:**

- [ ] All methods filter by `user_id` + `project`
- [ ] Cap returns `LIMIT_REACHED` at 50 incomplete
- [ ] Patch/delete foreign id → `NOT_FOUND`

**Verification:** `npm test -- src/server/__tests__/homeTodosService.test.ts`

**Dependencies:** Tasks 3, 4

**Files:**

- `src/server/services/homeTodosService.ts`

**Estimated scope:** Medium

---

## Task 7: Express routes + error wrapper

**Description:** Router with RBAC, flag middleware, REST handlers; `homeTodosRoute` maps `HomeTodosError` to status codes.

**Acceptance criteria:**

- [ ] Endpoints match spec table
- [ ] Flag off → 404 for non–super-admin
- [ ] Mount at `/api/projects/:projectId/home-todos`

**Verification:** `npm test -- src/server/__tests__/homeTodosRoutes.test.ts`

**Dependencies:** Tasks 5, 6

**Files:**

- `src/server/routes/homeTodos.ts`
- `src/server/routes/homeTodosRoute.ts`
- `src/server/routes/api.ts`

**Estimated scope:** Medium

---

## Checkpoint: Backend (after Tasks 1–7)

- [ ] Server unit tests for service and routes pass
- [ ] Migrations apply on scratch database

---

## Task 8: Server tests closure

**Description:** Ensure service and route tests cover happy paths, validation, flag off, forbidden project, and 409 limit.

**Acceptance criteria:**

- [ ] Cases in spec "Testing strategy" for server are implemented

**Verification:** `npm test -- src/server/__tests__/homeTodosService.test.ts src/server/__tests__/homeTodosRoutes.test.ts`

**Dependencies:** Task 7

**Files:**

- `src/server/__tests__/homeTodosService.test.ts`
- `src/server/__tests__/homeTodosRoutes.test.ts`

**Estimated scope:** Small

---

## Task 9: `useHomeTodos` hook + mutations

**Description:** TanStack Query list + create/patch/delete/clear mutations with credentials and query invalidation.

**Acceptance criteria:**

- [ ] Query disabled without project
- [ ] API errors surface as `HomeTodosApiError`

**Verification:** `npm test -- src/client/hooks/__tests__/useHomeTodos.test.ts`

**Dependencies:** Task 7

**Files:**

- `src/client/hooks/useHomeTodos.ts`
- `src/client/hooks/__tests__/useHomeTodos.test.ts`

**Estimated scope:** Medium

---

## Task 10: `HomeTodosCard` UI

**Description:** Card with input, add, list, toggle, delete, clear completed, states, testids, CSS module.

**Acceptance criteria:**

- [ ] All `data-testid` hooks from spec present
- [ ] Enter key adds task; max length 200

**Verification:** `npm test -- src/client/components/__tests__/HomeTodosCard.test.tsx`

**Dependencies:** Task 9

**Files:**

- `src/client/components/HomeTodosCard.tsx`
- `src/client/components/HomeTodosCard.module.css`
- `src/client/components/__tests__/HomeTodosCard.test.tsx`

**Estimated scope:** Medium

---

## Task 11: `ChatAgentPanel` integration

**Description:** Render card on Chat landing when `homeTodosEnabled` (project + flag or super admin).

**Acceptance criteria:**

- [ ] Card only on default landing block with skill pills
- [ ] Shared shell tests updated if needed

**Verification:** `npm test -- src/client/components/__tests__/ChatAgentPanel.sharedShell.test.tsx`

**Dependencies:** Task 10

**Files:**

- `src/client/components/ChatAgentPanel.tsx`
- `src/client/components/__tests__/ChatAgentPanel.sharedShell.test.tsx`

**Estimated scope:** Small

---

## Checkpoint: Client (after Tasks 9–11)

- [ ] Hook and component tests pass
- [ ] Manual: `/home` with flag on shows card

---

## Task 12: Integration tests

**Description:** Scratch DB tests for persistence isolation, ordering, cross-user patch; flag seed test.

**Acceptance criteria:**

- [ ] Criteria 3, 4, 8 from spec covered

**Verification:**

```bash
npm run test:integration -- tests/integration/home-todos-persistence.integration.test.ts tests/integration/home-todos-flag.integration.test.ts
```

**Dependencies:** Tasks 1–7

**Files:**

- `tests/integration/home-todos-persistence.integration.test.ts`
- `tests/integration/home-todos-flag.integration.test.ts`

**Estimated scope:** Medium

---

## Task 13: Playwright E2E + CI closure

**Description:** E2E spec for add/reload/complete/clear and flag-off; E2E seed route for flag; run full test, lint, build.

**Acceptance criteria:**

- [ ] E2E tagged `@home-todos` passes in CI configuration
- [ ] `npm test`, `npm run lint:check`, `npm run build` succeed

**Verification:**

```bash
npx playwright test tests/e2e/specs/home-todos.spec.ts
npm test
npm run lint:check
npm run build
```

**Dependencies:** Tasks 1–12

**Files:**

- `tests/e2e/specs/home-todos.spec.ts`
- `src/server/routes/e2eSetup.ts` (seed endpoint)
- `tests/e2e/data/seed.ts`

**Estimated scope:** Medium

---

## Checkpoint: Complete (after Task 13)

- [ ] All spec success criteria 1–8 verified
- [ ] Approved docs committed at `spec/` and `tasks/` paths
- [ ] Ready for PR review