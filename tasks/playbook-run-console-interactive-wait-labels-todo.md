# Task list: Playbook Run Console interactive wait labels

Source spec: `spec/SPEC-playbook-run-console-interactive-wait-labels.md`  
Issue: [#369](https://github.com/amergis-is/Apex/issues/369)

---

## Task 1: Implement interactive proposal branch in `personWaitLabel`

**Description:** Update `personWaitLabel` in `playbookRunConsoleModel.ts` so `interactive_agent` suspensions on the matching suspended step use **Needs approval** when `outputInline` represents an approvable interactive proposal, and **Needs a reply** otherwise. Keep `agentRunId` guard (return `null` when agent is working). Leave `PERSON_WAIT_LABEL` entries for `approval_gate` and `interview` unchanged; route `interactive_agent` through explicit logic instead of a single static map value.

**Acceptance criteria:**
- [ ] Suspended `interactive_agent`, `agentRunId` null, approvable proposal → **Needs approval**
- [ ] Same suspension without approvable proposal → **Needs a reply**
- [ ] Suspended `interactive_agent` with `agentRunId` set → `null`
- [ ] Non-matching step or non-suspended step → `null` (existing guards preserved)
- [ ] `approval_gate` / `interview` still use existing map labels

**Verification:**
- [ ] `npx tsc -p tsconfig.client.json --noEmit`
- [ ] Task 2 tests pass

**Dependencies:** None

**Files likely touched:**
- `src/client/components/playbookRunConsoleModel.ts`

**Estimated scope:** Small (1 file)

**Maps to AC:** 1, 2, 3, 4 (behavior); enables list/map without further component edits

---

## Task 2: Extend `personWaitLabel` unit tests

**Description:** Add fixtures in `playbookRunConsoleModel.test.ts` with `outputInline` draft objects. Cover proposal-ready, reply-needed, failed proposal, handoff-to-gate, agent working, and `approval_gate` regression. Reuse existing `run()` / `step()` helpers; set `stepType` and `outputInline` as needed for interactive drafts (`threadId`, `assigneeUserId`, plus proposal fields).

**Acceptance criteria:**
- [ ] Proposal-ready (`proposalText` non-empty, `proposalOk: true`, no `handoffToGate`) → **Needs approval**
- [ ] Missing or non-draft `outputInline` → **Needs a reply**
- [ ] `proposalOk: false` or empty `proposalText` → **Needs a reply**
- [ ] `handoffToGate` truthy → **Needs a reply**
- [ ] `agentRunId` set on interactive step → `null`
- [ ] `approval_gate` suspension on matching step → **Needs approval**
- [ ] Existing test “asks for a reply only when the agent is not working” updated or superseded to reflect new branches

**Verification:**
- [ ] `npx jest src/client/components/__tests__/playbookRunConsoleModel.test.ts --selectProjects client --no-coverage`

**Dependencies:** Task 1

**Files likely touched:**
- `src/client/components/__tests__/playbookRunConsoleModel.test.ts`

**Estimated scope:** Small (1 file)

**Maps to AC:** 6 (and documents AC 1–4)

---

## Task 3: Final verification and scope guard

**Description:** Run focused client checks. Confirm `PlaybookLiveStepPanel.tsx`, `PlaybookRunConsoleSteps.tsx`, and `PlaybookRunConsoleMap.tsx` were not modified unless Task 1 required no consumer changes (expected: model + tests only). Record manual check steps for QA.

**Acceptance criteria:**
- [ ] Client TypeScript passes
- [ ] `playbookRunConsoleModel.test.ts` passes
- [ ] No changes to workspace header (`PlaybookLiveStepPanel` / `chatStatusLabel`)
- [ ] Manual: on a run with interactive spec/plan step after READY FOR APPROVAL draft, list and map show **Needs approval**; workspace header still **Waiting for your approval**

**Verification:**
- [ ] `npx tsc -p tsconfig.client.json --noEmit`
- [ ] `npx jest src/client/components/__tests__/playbookRunConsoleModel.test.ts --selectProjects client --no-coverage`
- [ ] Optional: `npx jest src/client/components/__tests__/PlaybookLiveStepPanel.test.tsx --selectProjects client --no-coverage`

**Dependencies:** Task 2

**Files likely touched:** None (verification only)

**Estimated scope:** XS

**Maps to AC:** 5 (no panel change), 1–2 (manual list/map)

---

## Checkpoint: After Tasks 1–3

- [ ] All spec acceptance criteria satisfied
- [ ] Single label function feeds step list and map (`personWaitLabel`)
- [ ] Ready for PR / delivery commit of plan artifacts and implementation