# Tasks: Remove the ingest-artifact step and the Design doc validation playbook

Plan: `tasks/remove-ingest-artifact-step-plan.md`
Source spec: `spec/SPEC-remove-ingest-artifact-step.md`
Primary issue: [#372](https://github.com/amergis-is/Apex/issues/372)

**Conventions**

- SC means a success criterion in the spec.
- A test file with no path is in `src/server/__tests__/` (`.ts`) or `src/client/components/__tests__/` (`.tsx`).
- **Server types:** `npx tsc -p tsconfig.server.json --noEmit`
- **Client types:** `npx tsc -p tsconfig.client.json --noEmit`
- **Focused tests:** `npx jest playbook designDoc documentValidation Playbook`
- Jest does not report type errors here, so run the type checks too.

## Phase 1: Entry points

### Task 1: Move the read-only MCP tests

**Description:** Move the tests of `assertCursorAgentsUseReadOnlyMcp` and `resolvePlaybookMcpCapability` out of the file that Task 3 deletes. Use a small `cursor-agent` graph as the fixture.

**Acceptance criteria:**
- [ ] The new file accepts the read-only profile and refuses write-capable, unknown, and missing profiles.
- [ ] The old file no longer holds these tests, and no assertion is weaker.

**Verification:**
- [ ] `npx jest playbookMcpCapabilityService designDocValidationPlaybook --silent`

**Dependencies:** None
**Files:** `playbookMcpCapabilityService.test.ts` (new), `designDocValidationPlaybook.test.ts`
**Scope:** Small. **Covers:** SC12

### Task 2: Remove the validation-playbook route

**Description:** Remove `POST /design-docs/:id/validation-playbook` and the imports that only it uses. Keep every other validation route.

**Acceptance criteria:**
- [ ] A route test gets 404 from `POST /api/interviews/design-docs/:id/validation-playbook`.
- [ ] Tests of the other validation routes pass unchanged.

**Verification:**
- [ ] `npx jest interviewRoutes --silent`
- [ ] Server types

**Dependencies:** None
**Files:** `src/server/routes/interviews.ts`, `interviewRoutes.test.ts`
**Scope:** Small. **Covers:** SC7, SC11

### Task 3: Delete the start service and seed script

**Description:** Delete the service that starts the playbook and publishes its event, the seed script, and their tests. Remove the service's exemption from the registry test.

**Acceptance criteria:**
- [ ] The four files are gone and nothing imports them.
- [ ] The registry test passes without the exemption.

**Verification:**
- [ ] `npx jest playbookStepRegistry --silent`
- [ ] Server types
- [ ] `rg -n 'designDocValidationPlaybook' src scripts` finds nothing

**Dependencies:** Tasks 1, 2
**Files:** `src/server/services/designDocValidationPlaybookService.ts` (delete), `scripts/seed-design-doc-validation-playbook.ts` (delete), `designDocValidationPlaybook.test.ts` (delete), `designDocValidationPlaybookStart.test.ts` (delete), `playbookStepRegistry.test.ts`
**Scope:** Medium. **Covers:** SC7, SC11

### Checkpoint A

- [ ] Focused tests and server types pass
- [ ] The MCP tests pass in their new file

## Phase 2: Template and trigger

### Task 4: Remove the template

**Description:** Remove the template import, catalog entry, and graph file together, because the catalog is validated when it loads. Remove the code map path too, because lint checks it.

**Acceptance criteria:**
- [ ] The catalog holds only `core-interview` and `build-from-prompt`, with their current flags and permissions.
- [ ] Tests that used the removed template use `core-interview` and prove the same rules.
- [ ] Lint finds no missing code map path.

**Verification:**
- [ ] `npx jest playbookInterviewTemplate playbookTemplateBundling --silent`
- [ ] `npm run lint:check`

**Dependencies:** Task 3
**Files:** `src/server/services/playbookTemplateCatalogService.ts`, `src/server/playbookTemplates/catalog.json`, `src/server/playbookTemplates/design-doc-validation.json` (delete), `.cursor/CODEMAP.md`, `playbookInterviewTemplate.test.ts`
**Scope:** Medium. **Covers:** SC6

### Task 5: Remove the trigger event and mark saved ones as unsupported

**Description:** Remove the event from the shared list and its special mapping from the panel. When a user edits a saved trigger of that type, show the saved event as a disabled option with a no-longer-supported label and a linked note.

**Acceptance criteria:**
- [ ] The panel does not offer the event. A new trigger defaults to `interview.brief-completed`.
- [ ] A saved trigger of that type lists, opens as unsupported, and can be deleted. No other event appears as saved.
- [ ] The user can pick a supported event and save. A 400 from the server shows in the existing alert.

**Verification:**
- [ ] `npx jest PlaybookTriggersPanel playbookTriggerMapping --silent`
- [ ] Server types and client types
- [ ] Manual check: edit such a trigger with the keyboard and a screen reader

**Dependencies:** Task 3
**Files:** `src/shared/utils/playbookTriggerMapping.ts`, `src/client/components/PlaybookTriggersPanel.tsx`, `PlaybookTriggersPanel.test.tsx`, `playbookTriggerMapping.test.ts`
**Scope:** Medium. **Covers:** SC8, SC11

### Task 6: Prove that the server refuses the removed event

**Description:** Add tests only. The existing validation already uses the shared event list.

**Acceptance criteria:**
- [ ] Create and update with the removed event each return 400 over HTTP and write no row.
- [ ] Pause, resume, and delete still work for a saved trigger of that type.

**Verification:**
- [ ] `npx jest playbookTriggerUpdate playbookTriggerRoutes --silent`

**Dependencies:** Task 5
**Files:** `playbookTriggerUpdate.test.ts`, `playbookTriggerRoutes.test.ts` (new)
**Scope:** Small. **Covers:** SC8

### Checkpoint B

- [ ] Focused tests, both type checks, and `npm run lint:check` pass
- [ ] The route and event search in Task 15 finds only allowed tests

## Phase 3: Step and runtime

### Task 7: Repoint example-only tests

**Description:** Three tests use the removed step only as an example. Use a remaining step so each rule keeps its test.

**Acceptance criteria:**
- [ ] The gate detail test uses `notify` and still proves that leftover `${` text shows unchanged.
- [ ] The graph issue test uses `notify` in its branch example.
- [ ] The phase 2 adapter test branches on an `approval-gate` with `decision` equal to `approved`.

**Verification:**
- [ ] `npx jest playbookGateDetail playbookGraphIssues playbookPhase2ProductionAdapters --silent`

**Dependencies:** None
**Files:** `playbookGateDetail.test.ts`, `playbookGraphIssues.test.ts`, `playbookPhase2ProductionAdapters.test.ts`
**Scope:** Medium. **Covers:** SC3, SC10

### Task 8: Unregister the step and delete its adapter

**Description:** Remove the step from the registry and the adapter table, and delete the adapter with its test. A smaller split would break types or tests between tasks.

**Acceptance criteria:**
- [ ] The registry and server step list hold 14 types without `ingest-artifact`, and startup validation passes.
- [ ] `executeStep` for the old type rejects with `UnknownPlaybookStepTypeError`, with no permission query and no adapter call.
- [ ] Permission checks for other step types do not change.

**Verification:**
- [ ] `npx jest playbookStepRegistry playbookStepPaletteService playbookPermissionRecheck --silent`
- [ ] Server types
- [ ] `npm run test:integration -- --runInBand playbook-step-registry-startup` (needs a migrated database)

**Dependencies:** Tasks 3, 4, 7
**Files:** in `src/server/services/playbookSteps/`: `registry.ts`, `index.ts`, `ingestArtifactAdapter.ts` (delete). Tests: `playbookIngestArtifactAdapter.test.ts` (delete), `playbookStepRegistry.test.ts`, `playbookStepPaletteService.test.ts`, `playbookPermissionRecheck.test.ts`, `tests/integration/playbook-step-registry-startup.integration.test.ts`
**Scope:** Large by file count; two deletions and mostly short edits. **Covers:** SC1, SC2, SC4, SC10

### Task 9: Remove the stale-run handling

**Description:** Remove the `stale` checks and `PlaybookRunTerminatedError` from start, resume, and retry. Remove `IngestArtifactStepConfig`. Add a test for an old run that reaches the removed step.

**Acceptance criteria:**
- [ ] No source file names either removed symbol.
- [ ] On the unknown-type error, the runtime records the step as failed with that reason and completes nothing.
- [ ] Existing start, resume, and retry assertions pass unchanged.

**Verification:**
- [ ] `npx jest playbook --silent`
- [ ] Server types and client types

**Dependencies:** Task 8
**Files:** `src/server/services/playbookEngine/runtime.ts`, `src/server/services/playbookSteps/index.ts`, `src/shared/types/playbook.ts`, `playbookRuntimeGate.test.ts`
**Scope:** Medium. **Covers:** SC4, SC10

### Checkpoint C

- [ ] Focused tests and both type checks pass
- [ ] The startup test reports 14 step types
- [ ] Review the runtime diff before you continue

## Phase 4: Expiry and publish

### Task 10: Remove the validation timeout from reconciliation

**Description:** Remove `applyExpiredValidationTimeout`, its call, and unused imports. Correct the two comments that name the step. Keep the rest of the expiry flow.

**Acceptance criteria:**
- [ ] An expired step still fails its run and sends the same notifications.
- [ ] The sweep reads no run input for a validation timeout and writes to no design doc.
- [ ] The three normal validation suites pass with unchanged assertions.

**Verification:**
- [ ] `npx jest playbookReconciliationAgentTask --silent`
- [ ] `npx jest documentValidationService documentValidationTransition designDocValidationFlow --silent`
- [ ] Server types

**Dependencies:** Task 3
**Files:** `src/server/services/playbookReconciliationService.ts`, `src/server/services/playbookSteps/cursorAgentCompletion.ts`, `playbookReconciliationAgentTask.test.ts`
**Scope:** Medium. **Covers:** SC9, SC10

### Task 11: Prove that publish refuses the step

**Description:** Add tests only, for a draft that is valid except for the removed step. Store the nodes in run order.

**Acceptance criteria:**
- [ ] The guard names the step id and `ingest-artifact`.
- [ ] The publish route returns 400 with that message and `nodeId`, using the real guard error.

**Verification:**
- [ ] `npx jest playbookGraphIssues playbookDefinitionRoutes --silent`

**Dependencies:** Task 8
**Files:** `playbookGraphIssues.test.ts`, `playbookDefinitionRoutes.test.ts`
**Scope:** Small. **Covers:** SC3

### Checkpoint D

- [ ] Focused tests, server types, and `npm run lint:check` pass

## Phase 5: Client and documents

### Task 12: Remove the client catalog entry

**Description:** Remove the Ingest artifact entry and its unused icon import. Prove that the gallery omits the removed template.

**Acceptance criteria:**
- [ ] The step library does not show Ingest artifact.
- [ ] The gallery shows Core interview and Build from prompt, and not Design doc validation.

**Verification:**
- [ ] `npx jest PlaybookStepLibrary PlaybookTemplateGallery --silent`
- [ ] Client types

**Dependencies:** Tasks 4, 8
**Files:** `src/client/components/playbookStepCatalog.ts`, `PlaybookStepLibrary.test.tsx`, `PlaybookTemplateGallery.test.tsx`
**Scope:** Medium. **Covers:** SC1, SC6, SC10

### Task 13: Prove that old data still opens

**Description:** Add tests only. jsdom has no layout, so the canvas test replaces React Flow and renders the real step node.

**Acceptance criteria:**
- [ ] A saved draft and a past run render the step with its raw type name.
- [ ] The inspector opens the settings as JSON, and the user can delete the step.

**Verification:**
- [ ] `npx jest PlaybookCanvas PlaybookStepInspector PlaybookRunConsolePage --silent`
- [ ] Manual check: open such a draft, delete the step, and then connect two other steps

**Dependencies:** Task 12
**Files:** `PlaybookCanvas.test.tsx` (new), `PlaybookStepInspector.test.tsx`, `PlaybookRunConsolePage.test.tsx`
**Scope:** Medium. **Covers:** SC5

### Task 14: Update the documents

**Description:** Remove the step from the Playbook glossary row. Replace the runbook body with a short retirement note. Do not edit older plan documents.

**Acceptance criteria:**
- [ ] The glossary row does not name `ingest-artifact` and still reads correctly.
- [ ] The runbook says that the demo is retired and links #372.

**Verification:**
- [ ] `rg -n 'ingest-artifact' AGENTS.md .cursor/CODEMAP.md` finds nothing
- [ ] `npm run lint:check`

**Dependencies:** Task 8
**Files:** `AGENTS.md`, `design-docs/playbook-phase-2-demo-runbook.md`
**Scope:** Small. **Covers:** document changes in the spec scope

### Task 15: Full verification

**Description:** Run every check from the spec and compare the diff with the approved scope. Record the results in the PR. If no migrated database is available for the startup test, say so in the PR.

**Acceptance criteria:**
- [ ] Every check passes, and both searches find only the tests that the spec allows.
- [ ] The diff has no file under `migrations/`, no code that changes stored data, and no weaker regression assertion.

**Verification:**
- [ ] Server types and client types
- [ ] `npm run lint:check`
- [ ] Focused tests, then `npm test`
- [ ] `npm run build`
- [ ] `npm run test:integration -- --runInBand playbook-step-registry-startup`
- [ ] `rg -n 'ingest-artifact|IngestArtifact' src scripts`
- [ ] `rg -n 'validation-playbook|designDocValidationPlaybook|design-doc\.validation-requested' src scripts`
- [ ] `git diff --stat origin/main...HEAD`

**Dependencies:** Tasks 1-14
**Files:** None
**Scope:** Small. **Covers:** SC2, SC9, SC10, SC11, SC13, SC14

### Checkpoint E: Complete

- [ ] All 14 success criteria are met
- [ ] The PR links #372 and lists the points for the reviewer from the plan
- [ ] Ready for review
