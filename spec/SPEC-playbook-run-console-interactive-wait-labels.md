# Spec Delta: Playbook Run Console interactive wait labels — V1

Status: proposed

## Filed issues

- [#369 — Align Playbook Run Console wait labels for interactive steps](https://github.com/amergis-is/Apex/issues/369)

## Objective

Playbook approvers use the Run Console **step list** and **map** to see which step needs them. Today every suspended `interactive_agent` step shows **Needs a reply**, even when the agent has posted an approvable spec draft. The right workspace already shows **Waiting for your approval** in that case. This change aligns list and map labels with that distinction so approvers can trust the left rail and map.

## References

No existing `spec/SPEC-*.md` document covers this behavior. Technical context:

| Path | Role |
|------|------|
| `src/client/components/playbookRunConsoleModel.ts` | Current `personWaitLabel` (to change) |
| `src/client/components/PlaybookRunConsoleSteps.tsx` | Step list consumer |
| `src/client/components/PlaybookRunConsoleMap.tsx` | Map consumer |
| `src/client/components/PlaybookLiveStepPanel.tsx` | Workspace `chatStatusLabel` (unchanged; reference for proposal-ready rule) |
| `src/client/components/usePlaybookStepChat.ts` | Client draft projection from `outputInline` |
| `src/server/services/playbookSteps/interactiveProposal.ts` | `InteractiveStepDraft` on `outputInline` |

## Current behavior

- `personWaitLabel` returns **Needs a reply** for every run suspended on `interactive_agent` when the step has no open `agentRunId`.
- `PlaybookRunConsoleSteps` and `PlaybookRunConsoleMap` both call `personWaitLabel`; they stay in sync but both mislabel proposal-ready interactive steps.
- `approval_gate` suspensions show **Needs approval** via `PERSON_WAIT_LABEL`.
- Workspace header text comes from `chatStatusLabel` in `PlaybookLiveStepPanel.tsx`, not from `personWaitLabel`.

## New behavior

- One shared rule in or behind `personWaitLabel` sets person-wait copy for the **step list** and **map** only.
- For `interactive_agent` when `agentRunId` is null:
  - **Needs approval** when `outputInline` is an interactive draft with an approvable proposal: truthy `proposalText`, `proposalOk === true`, and no `handoffToGate` (same predicate as `chatStatusLabel` before its final reply fallback).
  - **Needs a reply** otherwise.
- When `agentRunId` is set → `null` (agent working); unchanged.
- Other suspend reasons in `PERSON_WAIT_LABEL` unchanged.

## Scope

- Person-wait labels on Run Console step list and map for `interactive_agent` suspensions.
- One code path so list and map cannot diverge.

## Exclusions

- Do **not** change right workspace header copy (`PlaybookLiveStepPanel`, including **Waiting for your approval**).
- Do not change `approval_gate` behavior, copy, or APIs except using `outputInline` already on the step projection.
- No playbook-definition, suspend-reason, or backend changes unless run detail lacks proposal fields (not expected).

## Assumptions

1. Run detail includes `outputInline` on each step with `proposalOk`, `proposalText`, and `handoffToGate` for interactive agent steps.
2. `isInteractiveTaskDraft(step.outputInline)` is enough to treat output as an interactive draft.
3. Implementation may add a pure helper but must not refactor `PlaybookLiveStepPanel` in this change.

## Commands (focused verification)

```bash
npx tsc -p tsconfig.client.json --noEmit
npx jest src/client/components/__tests__/playbookRunConsoleModel.test.ts --selectProjects client --no-coverage
```

Optional regression:

```bash
npx jest src/client/components/__tests__/PlaybookLiveStepPanel.test.tsx --selectProjects client --no-coverage
```

## Project structure

| Area | Path |
|------|------|
| Label rule | `src/client/components/playbookRunConsoleModel.ts` |
| Unit tests | `src/client/components/__tests__/playbookRunConsoleModel.test.ts` |
| This spec | `spec/SPEC-playbook-run-console-interactive-wait-labels.md` |

## Testing strategy

- **Unit:** Extend `playbookRunConsoleModel.test.ts` for proposal-ready → **Needs approval**; reply-needed, failed proposal, and `handoffToGate` → **Needs a reply**; `agentRunId` set → `null`; `approval_gate` → **Needs approval**.
- **Manual:** On a run with an interactive spec/plan step after a draft with `READY FOR APPROVAL`, confirm list and map show **Needs approval** while the workspace header stays **Waiting for your approval**.

## Boundaries

- **Always:** Single function for list and map; run focused Jest and client type-check before PR.
- **Ask first:** Shared refactor of workspace chat status.
- **Never:** Change workspace header strings for this issue.

## Acceptance criteria

1. Given an interactive step suspended with a ready-to-approve proposal, the step list row shows **Needs approval**.
2. Given the same run, the map node/badge for that step shows **Needs approval**.
3. Given an interactive step suspended while the agent waits for a user message (no approvable proposal), the step list and map show **Needs a reply**.
4. Given a run suspended on an `approval-gate` step, the step list and map still show **Needs approval** (no regression).
5. Given a ready-to-approve proposal, the right workspace header text is unchanged (still **Waiting for your approval** where it applies today).
6. Unit tests cover proposal-ready vs reply-needed cases for `personWaitLabel` (or the shared helper that feeds list and map).

## Out of scope (deferred)

- Merging `chatStatusLabel` and `personWaitLabel` into one module.
- Changing `WAITING_ON_LABEL` banner copy on `PlaybookRunConsolePage` for interactive steps.

## Open questions

None.