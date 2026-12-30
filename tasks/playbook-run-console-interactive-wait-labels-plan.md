# Implementation Plan: Playbook Run Console interactive wait labels

Source spec: `spec/SPEC-playbook-run-console-interactive-wait-labels.md`  
Filed issue: [#369 — Align Playbook Run Console wait labels for interactive steps](https://github.com/amergis-is/Apex/issues/369)

## Overview

Playbook approvers scan the Run Console **step list** (`PlaybookRunConsoleSteps.tsx`) and **map** (`PlaybookRunConsoleMap.tsx`) for person-wait badges. Today `personWaitLabel` always returns **Needs a reply** for suspended `interactive_agent` steps when `agentRunId` is null, even when the agent has posted an approvable spec draft. The workspace header already distinguishes that case via `chatStatusLabel` (**Waiting for your approval**). This PR aligns list and map copy with that distinction using one shared rule in `personWaitLabel`, without touching workspace header strings or backend APIs.

## Affected components

| Component / module | Role | Change |
|------------------|------|--------|
| `src/client/components/playbookRunConsoleModel.ts` | `personWaitLabel`, `PERSON_WAIT_LABEL` | **Implement** interactive proposal branch |
| `src/client/components/PlaybookRunConsoleSteps.tsx` | Calls `personWaitLabel` | **None** (consumer only) |
| `src/client/components/PlaybookRunConsoleMap.tsx` | Calls `personWaitLabel` | **None** (consumer only) |
| `src/client/components/PlaybookLiveStepPanel.tsx` | `chatStatusLabel` | **None** (reference predicate only) |
| `src/client/components/usePlaybookStepChat.ts` | `readChatDraft` from `outputInline` | **None** (optional reference; avoid importing hook module into model if a local predicate is clearer) |
| `src/client/components/PlaybookRunConsolePage.tsx` | Banner `waitingOn` uses `personWaitLabel` | **None** (`WAITING_ON_LABEL` banner copy is explicitly out of scope) |
| `src/client/components/__tests__/playbookRunConsoleModel.test.ts` | Unit tests | **Extend** |

## Interfaces and data

- **Input:** `PlaybookRunDetail` (suspension: `stepId`, `reason`) and `PlaybookStepRun` (`status`, `stepId`, `agentRunId`, `outputInline`).
- **`outputInline` shape** (interactive draft): server type `InteractiveStepDraft` in `interactiveProposal.ts`; client guard `isInteractiveTaskDraft()` from `src/shared/utils/playbookAgentTask.ts` (requires `threadId` + `assigneeUserId`). Proposal fields used on the client today: `proposalText`, `proposalOk`, `handoffToGate` (see `readChatDraft` in `usePlaybookStepChat.ts`).
- **Output:** `string | null` — existing labels **Needs approval**, **Needs a reply**, **Needs answers**; `null` when the run is not suspended on this step or the agent is working (`agentRunId` set on `interactive_agent`).

### Proposal-ready predicate (must match workspace logic)

Mirror `chatStatusLabel` in `PlaybookLiveStepPanel.tsx` *before* the **Waiting for your reply** fallback:

- Truthy `proposalText` (non-empty string after the same coercion as `readChatDraft` / `textField`)
- `proposalOk === true`
- No `handoffToGate` (workspace uses `!draft.handoff` where `handoff = Boolean(output?.handoffToGate)`)

Person-wait copy when true: **Needs approval** (not **Waiting for your approval** — that string stays workspace-only).

Otherwise for `interactive_agent` with `agentRunId` null: **Needs a reply**.

## Architecture decisions

1. **Single code path:** Implement branching inside `personWaitLabel` (and optionally a **pure** local helper in the same file, e.g. `interactiveAgentPersonWaitLabel(step)`). Do **not** remove the static map entry for `interactive_agent` without replacing it with explicit logic — handle `interactive_agent` before falling through to `PERSON_WAIT_LABEL[suspension.reason]`.
2. **No shared refactor with `chatStatusLabel`:** Duplicating the predicate in `playbookRunConsoleModel.ts` (or a tiny shared util under `src/shared/utils/` if imports stay hook-free) is acceptable; merging chat status and person-wait modules is deferred per spec.
3. **Use `isInteractiveTaskDraft(step.outputInline)`** before reading proposal fields, per spec assumptions; if inline output is missing or not a draft shape, treat as reply-needed (**Needs a reply**).
4. **Do not import React hooks:** Prefer `isInteractiveTaskDraft` + field reads over importing `usePlaybookStepChat.ts` if that file pulls hook dependencies; `readChatDraft` is pure but lives beside hooks — either import only `readChatDraft` or inline equivalent field reads for identical behavior.

## Migration and compatibility

- **Database / API:** None. Run detail already exposes `outputInline` on each step.
- **Backward compatibility:** Only UI label text changes for proposal-ready interactive suspensions (mislabeled **Needs a reply** → **Needs approval**). `approval_gate` and other suspend reasons unchanged. Workspace header unchanged.
- **Risk:** `PlaybookRunConsolePage` banner may still say “waiting on a reply in the agent chat” for interactive suspensions while the list shows **Needs approval**; spec defers `WAITING_ON_LABEL` changes — do not “fix” in this PR.

## Task list (index)

### Phase 1: Core label rule
- Task 1: Implement interactive proposal branch in `personWaitLabel`
- Task 2: Unit tests for `personWaitLabel` (maps to AC 1–4, 6)

### Checkpoint: Complete
- Task 3: Client type-check and focused Jest; confirm no edits to `PlaybookLiveStepPanel` (AC 5)

## Acceptance criteria mapping

| AC | Verification |
|----|----------------|
| 1. List shows **Needs approval** when proposal ready | Unit test on `personWaitLabel`; manual on step list |
| 2. Map shows **Needs approval** (same run) | Same function as list — unit test + manual on map |
| 3. Reply-needed interactive → **Needs a reply** | Unit tests: no draft, empty `proposalText`, `proposalOk: false`, `handoffToGate` set |
| 4. `approval_gate` regression → **Needs approval** | Unit test |
| 5. Workspace header unchanged | No file changes under `PlaybookLiveStepPanel.tsx`; optional `PlaybookLiveStepPanel.test.tsx` regression |
| 6. Unit tests cover cases | Task 2 |

## Risks and mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Predicate drifts from `chatStatusLabel` | Med | Document predicate in helper comment; mirror `readChatDraft` field coercion |
| `outputInline` missing on stale clients | Low | Spec assumes run detail includes fields; fall back to **Needs a reply** |
| Accidental scope creep (banner or panel) | Med | Touch only `playbookRunConsoleModel.ts` + tests |

## Open questions

None (per spec).

## Focused verification (PR)

```bash
npx tsc -p tsconfig.client.json --noEmit
npx jest src/client/components/__tests__/playbookRunConsoleModel.test.ts --selectProjects client --no-coverage
```

Optional regression:

```bash
npx jest src/client/components/__tests__/PlaybookLiveStepPanel.test.tsx --selectProjects client --no-coverage
```