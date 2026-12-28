# Spec: Home to-dos (Agent Home) — V1

## Filed issues

| Role | Issue | URL |
|------|-------|-----|
| Primary | Personal to-do list on Agent Home | https://github.com/amergis-is/Apex/issues/351 |
| Backend | Home to-dos: PostgreSQL model and API | https://github.com/amergis-is/Apex/issues/352 |
| UI | Home to-dos: Agent Home UI card | https://github.com/amergis-is/Apex/issues/353 |

## Objective

Give each signed-in user a **private scratch to-do list** on Agent Home (`/home`) for the **active project**. Tasks persist in PostgreSQL. They are **not** Azure DevOps items, My Work backlog items, or shared team lists.

Success means a user with `home:view` and flag `home-todos` can add, complete, delete, and clear completed tasks from a **My to-dos** card on the default Chat landing. Data survives reload and project switch. Other users cannot read or change someone else's tasks.

## Scope

- PostgreSQL table `home_todos` for per-user, per-project scratch items (title, completed flag, timestamps).
- REST API under `/api/projects/:projectId/home-todos`: list, create, patch (complete toggle), delete one, delete all completed.
- React **My to-dos** card on Agent Home Chat landing (empty conversation state), gated by `useFeatureFlag('home-todos')` with super-admin pilot bypass on client and server.
- Feature flag `home-todos` seeded via migration (disabled by default; standard Apex targeting).
- Server unit tests (service + routes), client component/hook tests, integration tests on a scratch DB, and one Playwright E2E path with stable `data-testid` hooks.
- Theming and keyboard access consistent with existing Agent Home surfaces (design tokens, focus rings, Enter to add).

## Exclusions

- No Azure DevOps or My Work integration.
- No due dates, reminders, in-app/Teams notifications, or multi-user sharing.
- No drag-and-drop reorder in V1 (list order is `created_at` descending).
- No AI or agent tools on todos.

## Assumptions

- Users reach Agent Home via existing `home:view` permission on the `chat` category (admin, member, viewer).
- Project scoping uses the same project name string as other `/api/projects/:projectId/*` routes (`requireProjectAccess`).
- Authentication is the existing session cookie; `app_users.oid` is the owner key.
- Super admins may pilot the feature with the flag off (server middleware and client render both allow bypass).

## Tech stack

- PostgreSQL + Drizzle ORM (`src/server/db/schema.ts`, `src/server/db/drizzle.ts`).
- Express routes with existing RBAC middleware.
- React 18, TanStack Query for client data.
- CSS Modules for the card (`HomeTodosCard.module.css`).
- Jest (server + client), Playwright E2E.

## Commands

```bash
# Apply migrations (local)
npm run migrate:local:up

# Unit tests
npm test

# Lint (includes codemap path check)
npm run lint:check

# Production build
npm run build

# Focused server tests
npm test -- src/server/__tests__/homeTodosService.test.ts src/server/__tests__/homeTodosRoutes.test.ts

# Focused client tests
npm test -- src/client/hooks/__tests__/useHomeTodos.test.ts src/client/components/__tests__/HomeTodosCard.test.tsx

# Integration (scratch DB)
npm run test:integration -- tests/integration/home-todos-persistence.integration.test.ts tests/integration/home-todos-flag.integration.test.ts

# E2E (project CI / local with env)
npx playwright test tests/e2e/specs/home-todos.spec.ts
```

## Project structure

| Area | Path |
|------|------|
| Spec | `spec/SPEC-home-todos.md` |
| Plan | `tasks/home-todos-plan.md` |
| Task list | `tasks/home-todos-todo.md` |
| Migration (table) | `migrations/20261228120000_home_todos.sql` |
| Migration (flag) | `migrations/20261228120100_seed_home_todos_flag.sql` |
| Shared types | `src/shared/types/homeTodos.ts`, `src/shared/types/featureFlags.ts` |
| Service | `src/server/services/homeTodosService.ts` |
| Routes | `src/server/routes/homeTodos.ts`, `src/server/routes/homeTodosRoute.ts` |
| Schema | `src/server/db/schema.ts` (`homeTodos` table) |
| Client hook | `src/client/hooks/useHomeTodos.ts` |
| UI | `src/client/components/HomeTodosCard.tsx`, `HomeTodosCard.module.css` |
| Integration | `src/client/components/ChatAgentPanel.tsx` |
| E2E | `tests/e2e/specs/home-todos.spec.ts` |

## Data model

Table `home_todos`:

| Column | Type | Notes |
|--------|------|--------|
| `id` | UUID PK | `gen_random_uuid()` |
| `user_id` | TEXT FK → `app_users(oid)` | ON DELETE CASCADE |
| `project` | TEXT | Project name (e.g. `MaxView`) |
| `title` | TEXT | Trimmed non-empty; max 200 chars in API |
| `completed` | BOOLEAN | Default `false` |
| `created_at` | TIMESTAMPTZ | Default `NOW()` |
| `updated_at` | TIMESTAMPTZ | Updated on patch |

Constraints / indexes:

- Check `length(btrim(title)) > 0`.
- Index `(user_id, project)` for list queries.

**Ordering:** Lists return rows ordered by `created_at` DESC (newest first). No manual sort field in V1.

**Limits:** At most **50 incomplete** (`completed = false`) todos per `(user_id, project)`. Creating another incomplete row when at cap returns HTTP **409** with code `LIMIT_REACHED` and a clear message.

## REST API

Base: `/api/projects/:projectId/home-todos`

Middleware stack (in order):

1. `requireProjectAccess` for `:projectId`
2. `requirePermission('home:view')`
3. Authenticated user id required (401 if missing)
4. Feature flag `home-todos` (unless super-admin request): when disabled → **404** `{ error: 'Not found' }` (no leak that the route exists)

All operations filter by authenticated `user_id` **and** `project` — no cross-user or cross-project access.

| Method | Path | Body | Success | Errors |
|--------|------|------|---------|--------|
| `GET` | `/` | — | 200 `{ items: HomeTodo[] }` | 401, 403, 404 (flag) |
| `POST` | `/` | `{ title: string }` | 201 `HomeTodo` | 401, 403, 404, 409 (`LIMIT_REACHED`), 422 validation |
| `PATCH` | `/:id` | `{ completed: boolean }` | 200 `HomeTodo` | 404 not found / not owner, 422 |
| `DELETE` | `/:id` | — | 204 | 404 |
| `DELETE` | `/completed` | — | 200 `{ deleted: number }` | 401, 403, 404 |

`HomeTodo` JSON: `id`, `project`, `title`, `completed`, `createdAt`, `updatedAt` (ISO strings).

Service errors map to `{ error, code }` with codes `VALIDATION`, `NOT_FOUND`, `LIMIT_REACHED`.

## UI

**Surface:** Agent Home Chat panel when there is **no active conversation** (default landing beside skill pills). Card is not shown on threaded conversation layouts that replace the landing.

**Flag gating (client):** Render when `selectedProject` is set and (`isSuperAdmin` OR `useFeatureFlag(HOME_TODOS_FLAG, project)`).

**Card behavior:**

- Heading: **My to-dos**
- Text input + **Add** button; Enter submits when title valid
- Loading, error, and empty states
- Each row: checkbox (complete toggle), title (struck-through when complete), **Delete**
- **Clear completed** button when any row is complete
- Mutations invalidate TanStack Query list (no stale list after add/toggle/delete/clear)
- `maxLength` 200 on input; disable add when empty or over limit

**Accessibility:** Labelled heading (`aria-labelledby`), checkbox `aria-label` per title, alerts on load/create errors, focus-visible on controls.

## Feature flag

- Key: `home-todos` (`HOME_TODOS_FLAG` in `src/shared/types/featureFlags.ts`).
- Seed migration inserts flag disabled, `lifecycle: active`, no default targeting.
- Platform Admin can enable per user/project/group per standard Apex flag UI.
- E2E seed route: `POST /api/e2e/setup/seed/home-todos-flag` for test projects.

## `data-testid` hooks

| Element | `data-testid` |
|---------|----------------|
| Card root | `home-todos-card` |
| Title input | `home-todos-input` |
| Add button | `home-todos-add` |
| Row | `home-todos-row` (+ `data-todo-id`) |
| Complete checkbox | `home-todos-complete` |
| Delete button | `home-todos-delete` |
| Clear completed | `home-todos-clear-completed` |

## Testing strategy

| Level | What |
|-------|------|
| Service unit | Title normalization, cap, owner-only patch/delete, clear completed count |
| Route unit | RBAC, flag off → 404, error status codes |
| Hook unit | Query key, mutation URLs |
| Component | Render, add flow, toggle/delete/clear handlers |
| Integration | Real DB: user/project isolation, order, cross-user patch denied |
| Flag integration | Seed migration registers `home-todos` |
| E2E | Flag on: add, reload, complete, clear; flag off: card absent |

## Boundaries

**Always:**

- Run targeted tests before declaring done.
- Use Drizzle + migration for schema changes.
- Keep owner checks in the service layer.
- Use CSS variables for colors/borders in the card.

**Ask first:**

- Changing global RBAC catalog or default role grants.
- Editing `package.json`, root CI, or `vite.config.ts`.

**Never:**

- Commit secrets or disable failing tests without approval.
- Expose another user's todos via list or id guess (must 404).
- Mirror todos into ADO or shared work queues in V1.

## Success criteria

1. With `home-todos` enabled and `home:view`, the **My to-dos** card appears on Agent Home Chat landing for the active project.
2. User can add a task, see it after full page reload, mark it complete, delete it, and clear all completed tasks.
3. Another user in the same project cannot read or mutate the first user's tasks (API returns 403/404 as appropriate).
4. Switching project shows that project's list only; lists do not mix across projects.
5. With the flag off, the card and API are unavailable to non–super-admin users (UI hidden; API returns 404).
6. Automated tests cover create/toggle/delete/clear and authorization failure for a non-owner.
7. Active incomplete cap (50 per user per project) is enforced with HTTP 409 and `LIMIT_REACHED` when exceeded.
8. List order is newest-first; card meets theme tokens and is keyboard operable (Enter to add, labelled controls).

## Out of scope (deferred)

- Due dates and reminders — requires notification product decisions.
- Shared team lists — conflicts with private scratch semantics.
- Drag-and-drop reorder — defer until user demand; V1 uses created time order.
- Agent/skills integration on todo items — not part of scratch list UX.

## Open questions

- None for V1; flag rollout is handled via Platform Admin targeting after merge.