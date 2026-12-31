# Spec Delta: Remove the ingest-artifact step and the Design doc validation playbook

Status: proposed

Primary issue: [#372](https://github.com/amergis-is/Apex/issues/372)

## Original documents

No earlier `spec/SPEC-*` file covers this feature. This delta changes behavior described in:

- [Playbook product expansion](../design-docs/playbook-product-expansion.plan.md): the closed step registry list.
- [Playbook product expansion, part 2](../design-docs/playbook-product-expansion-part-2.plan.md): decision D3, TPL-006 (the template), and TRG-008 (the trigger event).
- [Playbook Phase 2 demo runbook](../design-docs/playbook-phase-2-demo-runbook.md): the demo of this playbook.

Context also used: `AGENTS.md`, `context.md`, `.cursor/CODEMAP.md`, and [Playbook artifact transition inventory](../design-docs/playbook-artifact-transition-inventory.md), which describes the normal validation path that stays.

## Objective

Remove the `ingest-artifact` Playbook step and the built-in Design doc validation playbook completely. Authors then see only steps and templates that Apex supports. Normal PRD and design doc validation keeps working as it does today.

## Current Behavior

- The step library lists Ingest artifact, and the server registers `ingest-artifact` with a descriptor and an adapter. The step writes a validation scorecard to a PRD or design doc.
- The template gallery lists Design doc validation. A seed script can also publish it.
- `POST /design-docs/:id/validation-playbook` starts that playbook for the document owner and publishes `design-doc.validation-requested`.
- The trigger panel offers `design-doc.validation-requested` and maps its input.
- When a run that carries design doc validation input expires, reconciliation can write a timeout result to the design doc.

## New Behavior

### Authoring

- The step library, the server step list, and the template gallery no longer show the removed items.
- Publishing a draft that contains the step is refused with a 400 error that names the step id and `ingest-artifact`. Other graph faults, such as size or topology, may be reported first.
- A saved draft still opens. The step shows its raw type name and a generic icon, and its settings open as JSON. The author must delete the step before the canvas accepts new connections.

### Runs

- A published version that contains the step can still start. Steps before it run, and can use an agent turn. The run then fails at the step with the unknown-step-type error.
- The removed step writes no scorecard.
- A past run still opens and shows the step with its raw type name.
- An approval with an approver pool that reviews this step's input cannot load its details. The request returns an error and the panel shows its existing error message. A user can cancel the run or let it expire.

### Triggers

- The trigger panel does not offer `design-doc.validation-requested`. Its default Apex event becomes the first remaining event.
- A saved trigger of that type still lists, and can be paused, resumed, or deleted. It never starts a run, because nothing publishes the event.
- When a user edits such a trigger, the panel shows that the saved event is no longer supported. It must not show another event as if it were saved. The user picks a supported event or deletes the trigger.
- The server refuses to create or update a trigger with the removed type (400), and the panel shows the error.

### API

- `POST /design-docs/:id/validation-playbook` returns 404 because the route does not exist.

## What Must Not Change

- `documentValidationService`, the validation adapters, and every other `/design-docs/:id/validation*` route.
- Score, report, and status saved by normal PRD and design doc validation.
- The `design-doc-validation` skill, its project settings, and its AI cost category.
- All other step types, including the `scorecard` and `reportMd` outputs of `cursor-agent`.
- Core interview and Build from prompt, with their current flags and permissions.
- All other trigger events and the rest of the run expiry flow.
- The rule that Playbook agents may use only read-only MCP profiles.
- Saved playbooks, published versions, installed copies of the template, saved triggers, and run history. No row is migrated, rewritten, or deleted.

## Scope

### Delete

- `src/server/services/playbookSteps/ingestArtifactAdapter.ts`
- `src/server/services/designDocValidationPlaybookService.ts`
- `src/server/playbookTemplates/design-doc-validation.json`
- `scripts/seed-design-doc-validation-playbook.ts`
- `src/server/__tests__/playbookIngestArtifactAdapter.test.ts`
- `src/server/__tests__/designDocValidationPlaybookStart.test.ts`
- `src/server/__tests__/designDocValidationPlaybook.test.ts`, after its read-only MCP tests move (see Test Strategy)

### Change: server

- `src/server/services/playbookSteps/registry.ts`: remove the type, schemas, descriptor, permission special case, and startup list entry.
- `src/server/services/playbookSteps/index.ts`: remove the adapter entry and `PlaybookRunTerminatedError`.
- `src/server/services/playbookEngine/runtime.ts`: remove the `stale` checks and the handling of `PlaybookRunTerminatedError`.
- `src/server/services/playbookReconciliationService.ts`: remove `applyExpiredValidationTimeout`, imports that become unused, and the comment that names the step.
- `src/server/services/playbookSteps/cursorAgentCompletion.ts`: correct the comment that names the step.
- `src/server/services/playbookTemplateCatalogService.ts` and `src/server/playbookTemplates/catalog.json`: remove the template entry.
- `src/server/routes/interviews.ts`: remove the `validation-playbook` route and its imports.

### Change: shared and client

- `src/shared/types/playbook.ts`: remove `IngestArtifactStepConfig`.
- `src/shared/utils/playbookTriggerMapping.ts`: remove the event type.
- `src/client/components/playbookStepCatalog.ts`: remove the entry and the unused icon import.
- `src/client/components/PlaybookTriggersPanel.tsx`: remove the special mapping and handle a saved event that is no longer supported.

### Change: documents

- `AGENTS.md`: remove the step from the Playbook glossary row.
- `.cursor/CODEMAP.md`: remove the deleted template path. `npm run lint:check` fails on missing paths.
- `design-docs/playbook-phase-2-demo-runbook.md`: replace the body with a short retirement note that links #372.

## Exclusions

- No replacement step and no hidden or deprecated state.
- No database migration.
- No edit to older plan documents; they remain as history.
- No change to generic handling of unknown step types, beyond tests that prove the behavior above.

## Assumptions

- **A1.** The trigger event and its input mapping go, because only the removed service publishes the event.
- **A2.** The `stale` handling and `PlaybookRunTerminatedError` go, because no other step reaches them.
- **A3.** `applyExpiredValidationTimeout` goes, because only the removed playbook and trigger mapping supply its input among built-in features. If a scoring step from an old run expires after deploy, Apex no longer records a timeout on the design doc. The author can cancel validation and start it again. A custom run given the same input by hand also loses this behavior.
- **A4.** A saved trigger with the removed event shows as unsupported on edit. Apex does not change or delete it.
- **A5.** A run may fail at the removed step after its agent step has finished. The existing chat sync may still save that agent's scorecard when the design doc is `validating` and linked to the same thread. The removed step itself writes nothing.
- **A6.** The Phase 2 runbook becomes a short note, because every part of the demo depends on removed code.

## Check Commands

- Client types: `npx tsc -p tsconfig.client.json --noEmit`
- Server types: `npx tsc -p tsconfig.server.json --noEmit`
- Lint, including code map paths: `npm run lint:check`
- Focused tests: `npx jest playbook designDoc documentValidation Playbook`
- Full tests: `npm test`
- Build: `npm run build`
- Startup integration test (needs a migrated database): `npm run test:integration -- --runInBand playbook-step-registry-startup`
- Step search: `rg -n "ingest-artifact|IngestArtifact" src scripts`
- Route and event search: `rg -n "validation-playbook|designDocValidationPlaybook|design-doc\.validation-requested" src scripts`

## Test Strategy

**Keep coverage that would be lost.** `designDocValidationPlaybook.test.ts` holds the only direct tests of `assertCursorAgentsUseReadOnlyMcp` and `resolvePlaybookMcpCapability`. Before deleting it, move those tests to a `playbookMcpCapabilityService` test file and use a small `cursor-agent` graph as the fixture. Cover the read-only profile, and refusal of write-capable, unknown, and missing profiles.

**Update shared tests.**

- In `src/server/__tests__/`: `playbookStepPaletteService`, `playbookStepRegistry`, `playbookPermissionRecheck`, `playbookPhase2ProductionAdapters`, `playbookGateDetail`, `playbookGraphIssues`, `playbookInterviewTemplate`, `playbookTriggerMapping`, and `playbookReconciliationAgentTask`.
- In `src/client/components/__tests__/`: `PlaybookStepLibrary`.
- In `tests/integration/`: `playbook-step-registry-startup` expects 14 step types instead of 15.
- Where a test uses the removed step only as an example, use a remaining step so the test still proves the same rule.

**Add tests.**

- Server: publish refusal, run failure at the step with no document write, absence from the step list and template catalog, 404 for the removed route, and 400 for saving the removed trigger event.
- Client: a saved draft and a past run with the step render without a crash; the gallery omits the template; the trigger panel lists and edits a saved trigger of the removed type.

**Regression.** Run the existing `documentValidationService`, `documentValidationTransition.contract`, and `designDocValidationFlow` tests without weakening their assertions.

## Success Criteria

1. The step library does not show Ingest artifact, and the server step list does not include `ingest-artifact`.
2. The server starts with no missing-step-type error and registers 14 step types.
3. Publishing an otherwise valid draft that contains the step returns 400. The error names the step id and `ingest-artifact`.
4. An existing run that reaches the step fails with an unknown-step-type error. The step writes no scorecard.
5. A saved playbook and a past run that contain the step open without a page crash.
6. The gallery does not show Design doc validation. Core interview and Build from prompt appear under their current flags and permissions.
7. `POST /design-docs/:id/validation-playbook` returns 404 because the route no longer exists.
8. The trigger panel does not offer `design-doc.validation-requested`. A saved trigger of that type lists, opens for edit, and can be deleted. On edit, the panel marks the event as unsupported and does not show another event as saved.
9. Normal PRD and design doc validation still save score, report, and status, and their existing tests pass.
10. A search of `src/` and `scripts/` finds no `ingest-artifact` except in tests that check refusal or display of old data.
11. A search of `src/` and `scripts/` finds no `design-doc.validation-requested` or `validation-playbook` except in tests that check old triggers or the removed route.
12. The read-only MCP tests exist outside the deleted file and pass.
13. No migration is added, and no code changes saved playbooks, published versions, triggers, or run history.
14. Type checks, lint, the test suite, the build, and the startup integration test pass.

## Boundaries

- **Always:** keep normal validation behavior unchanged; move the read-only MCP tests before deleting their file; run the check commands before review.
- **Ask first:** any change to another step type, template, or trigger; any change to stored data; any new handling for old runs beyond this spec.
- **Never:** migrate or delete saved playbooks, versions, triggers, or run history; keep a hidden or deprecated form of the step; remove or weaken a test of behavior that stays.

## Open Questions

None.
