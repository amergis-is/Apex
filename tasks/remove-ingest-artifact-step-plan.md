# Implementation Plan: Remove the ingest-artifact step and the Design doc validation playbook

Source spec: `spec/SPEC-remove-ingest-artifact-step.md`
Primary issue: [#372](https://github.com/amergis-is/Apex/issues/372)
Task details: `tasks/remove-ingest-artifact-step-todo.md`

## Overview

One PR removes the `ingest-artifact` step, the Design doc validation template, the route and service that start it, and the `design-doc.validation-requested` trigger event. Normal PRD and design doc validation does not change. Stored data stays as it is: old data must still open, and the server must refuse to publish or save the removed items again.

This plan comes from reading the source. No check was run while planning.

## Affected Components

**Server** (under `src/server/`)

- `services/playbookSteps/registry.ts`: remove the type, schemas, descriptor, permission special case, startup list entry, and config type import and re-export.
- `services/playbookSteps/index.ts`: remove the adapter entry, then `PlaybookRunTerminatedError`.
- `services/playbookSteps/ingestArtifactAdapter.ts`: delete.
- `services/playbookEngine/runtime.ts`: remove the `stale` checks and `PlaybookRunTerminatedError` handling in start, resume, and retry.
- `services/playbookReconciliationService.ts`: remove `applyExpiredValidationTimeout`, its call, unused imports, and the comment that names the step.
- `services/playbookSteps/cursorAgentCompletion.ts`: correct one comment.
- `services/designDocValidationPlaybookService.ts`: delete.
- `services/playbookTemplateCatalogService.ts`, `playbookTemplates/catalog.json`: remove the template entry.
- `playbookTemplates/design-doc-validation.json`: delete.
- `routes/interviews.ts`: remove the `validation-playbook` route and its imports.

**Script:** delete `scripts/seed-design-doc-validation-playbook.ts`.

**Shared and client**

- `src/shared/types/playbook.ts`: remove `IngestArtifactStepConfig`.
- `src/shared/utils/playbookTriggerMapping.ts`: remove the event type.
- `src/client/components/playbookStepCatalog.ts`: remove the entry and the `FileInput` import.
- `src/client/components/PlaybookTriggersPanel.tsx`: remove the special mapping and handle an unsupported saved event.

**Documents:** `AGENTS.md`, `.cursor/CODEMAP.md`, `design-docs/playbook-phase-2-demo-runbook.md`.

**Read and left unchanged:** the publish guard, the Playbook routes, trigger validation, the template service, the step inspector, the canvas, and the run console. They already refuse or display unknown types as the spec requires.

## Interfaces

| Interface | After this PR |
|---|---|
| Registered step types | 14 (was 15) |
| `POST /api/interviews/design-docs/:id/validation-playbook` | 404, no matching route |
| Publish a draft with the step | 400 that names the step id and `ingest-artifact` |
| Create or update a trigger with the removed event | 400 from the existing validation |
| List, pause, resume, or delete such a trigger | Works as today |
| Default Apex event in the trigger panel | `interview.brief-completed` |
| A run that reaches the step | Fails with `UnknownPlaybookStepTypeError` before any adapter call |

## Data, Migration, and Compatibility

- **No migration.** Trigger `event_type` is plain text with no list of allowed values. Step types live inside stored graphs.
- **No stored row changes.** No code rewrites or deletes playbooks, versions, triggers, or runs.
- **Published versions.** `startRun` does not repeat the publish checks. An old version starts, runs the earlier steps, and fails at the removed step.
- **Open approvals.** A pooled approval that reviews the removed step cannot load its details. The panel shows its existing error. A user can cancel the run or let it expire.
- **Expired scoring steps.** Apex no longer writes a timeout to the design doc for an old run (spec A3). The run still expires.
- **Rollback.** Revert the PR. No data needs repair, but runs that failed at the step stay failed.

## Architecture Decisions

1. **Use the existing unknown-type handling.** Add tests there, but no code, denylist, or deprecated state.
2. **Remove callers first.** The service publishes the event, so it goes before the event type. The catalog is validated when it loads, so the template goes before the step.
3. **Move the read-only MCP tests first.** They are the only direct tests of that rule.
4. **Unregister the step in one task.** The adapter uses the registry, and the inventory tests compare exact lists.
5. **Clean the runtime after the adapter goes.** The adapter is the only source of `outcome: 'stale'`.
6. **Show an unsupported saved event as itself.** Add a disabled option with the saved value and a no-longer-supported label. Link a note with `aria-describedby`. Keep Save enabled so the server's 400 appears in the existing alert.
7. **Keep the other input-mapping rules.** A new Apex trigger or a changed event sends an empty mapping. Any other edit keeps the saved mapping.

## Task List

**Phase 1: Entry points**
- [ ] Task 1: Move the read-only MCP tests
- [ ] Task 2: Remove the `validation-playbook` route
- [ ] Task 3: Delete the start service and seed script (after 1, 2)
- [ ] Checkpoint A

**Phase 2: Template and trigger**
- [ ] Task 4: Remove the template (after 3)
- [ ] Task 5: Remove the trigger event and mark saved ones as unsupported (after 3)
- [ ] Task 6: Prove that the server refuses the removed event (after 5)
- [ ] Checkpoint B

**Phase 3: Step and runtime**
- [ ] Task 7: Repoint example-only tests
- [ ] Task 8: Unregister the step and delete its adapter (after 3, 4, 7)
- [ ] Task 9: Remove the stale-run handling (after 8)
- [ ] Checkpoint C

**Phase 4: Expiry and publish**
- [ ] Task 10: Remove the validation timeout from reconciliation (after 3)
- [ ] Task 11: Prove that publish refuses the step (after 8)
- [ ] Checkpoint D

**Phase 5: Client and documents**
- [ ] Task 12: Remove the client catalog entry (after 4, 8)
- [ ] Task 13: Prove that old data still opens (after 12)
- [ ] Task 14: Update the documents (after 8)
- [ ] Task 15: Full verification (after all)
- [ ] Checkpoint E

## Success Criteria Map

| Criterion | Tasks |
|---|---|
| 1. Step library and server list omit the step | 8, 12 |
| 2. Server starts with 14 types | 8, 15 |
| 3. Publish returns 400 | 7, 11 |
| 4. Old run fails and the step writes no scorecard | 8, 9 |
| 5. Saved playbook and past run open | 13 |
| 6. Gallery omits the template | 4, 12 |
| 7. Route returns 404 | 2, 3 |
| 8. Trigger panel behavior | 5, 6 |
| 9. Normal validation unchanged | 10, 15 |
| 10. Step search clean | 7, 8, 9, 10, 12, 15 |
| 11. Route and event search clean | 2, 3, 5, 15 |
| 12. MCP tests moved and passing | 1 |
| 13. No migration or stored-data change | 15 |
| 14. All checks pass | 15 |

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Read-only MCP coverage is lost | High | Task 1 comes before the deletion in Task 3. |
| Normal validation changes | High | Do not edit its service or adapters. Run its three regression suites unchanged. |
| Server fails at startup because the registry and its list differ | High | Task 8 changes both. The startup test expects 14. |
| Runtime cleanup removes a path that another step uses | Medium | No other source of `stale` was found. Task 9 adds a run-failure test. |
| Panel shows a supported event as if it were saved | Medium | Task 5 tests the select value and the note. |
| Task 8 touches eight files | Low | Two are deletions and most others are short edits. |

## Points for the reviewer

These points do not block the work. Each one keeps the approved scope.

1. **Publish message in one node order.** If a `branch` node is stored before the removed step and reads it, the 400 names `ingest-artifact` but not the step id. A fix would change generic handling, which the spec excludes.
2. **Other ways to start a saved trigger.** The `run-now` endpoint, dead-letter replay, and receipts left to retry could still start a run from a saved trigger of the removed type. A run of the old template would fail at the removed step. This plan adds no code for it.
3. **Unused shared type.** `DesignDocValidationRunInput` already has no users. The spec does not list it, so it stays.
4. **Changelog.** The spec does not list `public/CHANGELOG.json`, so this plan does not edit it.

## Open Questions

None.
