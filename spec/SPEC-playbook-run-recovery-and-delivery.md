# Spec: Playbook run recovery, delivery, and cost

Status: Parts 1 to 5 and Round 2 review decisions implemented in one draft PR, waiting for approval. The items in [Work in the IDE](#work-in-the-ide-with-the-user) are not started. They need production access and the user.

## How to use this spec

This spec is for a coding agent or a person who continues the work. The Agent Skills kit in `agent-skills/` supplies the method. Do not edit that folder. Read `AGENTS.md`, `.cursor/rules/playbooks.mdc`, and `.cursor/rules/scope-discipline.mdc` first.

All work is on one branch, in order, with separate commits for each part. Each part section below stands alone.

| Part | Subject | Status | Kit skills that fit |
| --- | --- | --- | --- |
| 0 | Migration 046b (production repair that already ran) | Implemented | `deprecation-and-migration` |
| 1 | Retry and continue after a correctable error, plus admin takeover | Implemented, awaiting approval | `debugging-and-error-recovery`, `test-driven-development` |
| 2 | Agent log and status for run viewers | Implemented, awaiting approval | `security-and-hardening`, `observability-and-instrumentation` |
| 3 | Approval in the chat, QA review, large documents | Implemented, awaiting approval | `api-and-interface-design`, `test-driven-development` |
| 4 | Agent-step integration operations, template installation, publish checks | Implemented, awaiting approval | `documentation-and-adrs`, `doubt-driven-development` |
| 5 | Shared run context, models, cost display, price-weighted allocation, measurement | Implemented, awaiting approval | `context-engineering`, `performance-optimization`, `incremental-implementation` |
| Template | Update of installed production copies | Not started. Needs the IDE, production access, and approval | `shipping-and-launch` |

## Objective

A person who starts a Playbook run can correct a setup error and continue the same run. A Playbook admin can take over and retry a blocked run if the initiator loses access. Everyone who may view the run can follow its agents. The person approves each document once, at the point where they can still ask for changes. Agent steps of one run share what they learned, and authors can see accurate run costs.

Many teams use Playbooks. Platform code must not depend on one template, its step ids, GitHub, or Apex.

## References

- Production run `3fc593da-b22b-4f74-86aa-bb7dcc993dc1`, template `agent-skills-to-pr` version 9.
- [PR #373](https://github.com/amergis-is/Apex/pull/373), which that run opened. Do not retry, reset, or repair the run: a second delivery could open another PR.
- `src/server/playbookTemplates/agent-skills-to-pr.json` and `catalog.json`.
- `src/server/services/playbookEngine/runtime.ts`, `src/server/services/playbookSteps/`, `src/server/services/playbookAdvanceService.ts`.

## Evidence

Nobody read the production database, logs, or run page for this work.

| Finding | Evidence |
| --- | --- |
| Delivery failed at once because `my-work-cloud-agent` was off | Reported from production, not checked here |
| A setup error set the step to `failed`, which Retry does not accept, and also failed the engine record | Confirmed in code and by test |
| Repairing only the Apex rows cannot revive a failed engine record | Mechanism confirmed by test. That it happened to this run is inferred |
| A run did not check later steps for missing setup when it started | Confirmed in code and by test |
| The failure reason went only to the server log | Confirmed in code |
| Only the author could read the cloud agent log, and the phase stayed at Queued until the first event | Confirmed in code. The My Work router also required `dev-workbench:view` and the Developer group |
| A valid proposal closed the intake chat before the person could answer | Confirmed in code |
| The 24,000-character limit forced a rewrite turn | Limit confirmed in code. The extra turn is reported from production |
| Delivery cost about $0.01 | Reported. The figure is not real: when the SDK reports no usage, Apex estimates tokens from the launch prompt and the result text only. Confirmed in code |
| `qa` cost almost twice `spec` for a similar number of tokens | Reported. Two causes are possible in code (see Part 5). Which one applies is inferred |
| `spec`, `plan`, and `qa` read the same 31 files | Reported from production, not checked here |

## Scope

- The five parts below, their tests, and this spec.
- One increase of the template version, from 9 to 10.
- Price-weighted hourly allocation of the Cursor bill (`aiCostAllocationService.ts`) for new allocations only.

## Out of scope

- Merge, deploy, publish, writing production data.
- Updating installed template copies.
- Changing CI, `package.json`, `src/server/index.ts`, `src/server/routes/auth.ts`, `.env.example`, or TypeScript, Jest, and Vite config.
- Merging PR #373.
- Rewriting historical cost allocation rows.
- Author cost warnings, hard cost limits, and a fixed dollar target.
- Branch arms that join again (deferred).

## Assumptions

1. Published versions are immutable and a run keeps its version.
2. The production project has a default model. The run used `claude-opus-5-6`.
3. PR #373 merged to `main` first. This branch resolves the conflict in `playbookEngine/runtime.ts`.

## Commands

```bash
npx tsc -p tsconfig.server.json --noEmit
npx tsc -p tsconfig.client.json --noEmit
npx jest src/server/__tests__/playbook src/server/__tests__/aiCost src/server/__tests__/cursorAgentCompletion
npx jest src/client/components/__tests__/Playbook src/client/components/__tests__/ArtifactUsage src/client/utils src/client/hooks
export TEST_DATABASE_URL=postgresql://test:test@localhost:5432/aipilot_e2e
NODE_OPTIONS=--experimental-vm-modules npx jest --config jest.config.integration.js "tests/integration/(playbook|build|ai-cost)"
```

Pull request CI runs the full lint, build, and test suites. Do not run them in the cloud VM.

## Project structure

| Path | Content |
| --- | --- |
| `src/server/services/playbookEngine/` | The only code that touches the workflow engine |
| `src/server/services/playbookSteps/` | Step types and their adapters |
| `src/server/services/playbookRunContext*.ts` | Shared run context (Part 5) |
| `src/server/services/playbookActingUser.ts` | Acting user resolution for admin retry takeover (Part 1) |
| `src/server/services/playbookPublishSetup.ts` | Publish-time project setup checks (Part 4) |
| `src/server/services/aiCostAllocationService.ts` | Price-weighted hourly Cursor bill allocation (Part 5) |
| `src/server/playbookTemplates/` | Shipped templates. Workflow content belongs here, not in platform code |
| `src/shared/types/playbook*.ts` | Types that the client and server share |
| `migrations/` | SQL migrations. New files sort after `20261230231000` |
| `tests/integration/playbook-*.integration.test.ts` | Tests with the real engine and a scratch database |
| `tests/e2e/specs/playbook-template-publish.spec.ts` | Browser test for template install, edit, save, and publish |

## Testing strategy

- Engine, retry, permissions, cost allocation, and isolation: integration tests with a real database. Only the agent runtime and outside services are replaced.
- Parsing, rendering, size limits, and cost labels: unit tests.
- Canvas and inspector: component tests, plus a focused Playwright test for template install, edit, save, and publish.

## Boundaries

**Always**: write a failing test before a fix; keep existing published versions working as they do now; check access through the run and its project; say when a cost is estimated or unknown.

**Ask first**: config or CI changes; a new migration outside this spec; a hard cost limit.

**Never**: repeat an external write in a retry; cut approved text without telling anyone; retry the production run; write production data; edit `agent-skills/`; put workflow-specific names in platform code.

## Part 0: Migration 046b

`migrations/20261230211116_046b_repair-playbook-run-step8-retry.sql` records a repair that already ran in production. Do not rename or edit it. New migrations must sort after it.

## Part 1: Retry and continue

Depends on: nothing.

**Before.** An adapter that met a setup error failed the step for good and threw. The engine record failed too, so nothing could continue the run.

**Now.**

- `PlaybookStepBlockedError` means that a person can correct the problem and that nothing was written outside Apex. The engine marks the step `failed_retryable` and suspends its own record. Retry then continues to the next steps.
- `SETUP_CHECKS` lets a step type declare what it needs. `startRun` checks every step before the first one runs and answers 409 `PLAYBOOK_SETUP_REQUIRED` with the list of what to correct.
- `playbook_runs.failure_reason` stores why a run failed. The run page shows it.
- **Admin retry takeover.** When the current acting user loses `playbooks:run` in the run's project, a Playbook admin with current `playbooks:admin` in that project can retry a `failed_retryable` step. Apex records the admin in `playbook_runs.acting_user_id` (`playbookActingUser.ts`, migration `20261231142000_playbook-run-acting-user.sql`) so later steps run under the admin's current permission instead of the removed initiator's authority. `initiator_user_id` stays unchanged for history. The run console header shows "Acts as X since a retry". A person without access still cannot retry.

**Can be retried**: cloud agent eligibility and conflict errors; a repository that does not match the issue; an interview flag or profile; builds that are off; a repository that is not approved; a notify group with no members; an interactive assignee who has not signed in or has no permission; read-only connector errors; a start failure of an agent without external writes; an empty approver pool.

**Cannot be retried**: an invalid issue number or link; a missing work item; connector writes (the issue set keeps its own duplicate protection); `apex-action`; agents with `allowExternalWrites`. PR #373 removed `ingest-artifact`.

**Acceptance criteria**

1. With the real engine: setup error, Retry shown, setup corrected, Retry, the step completes, the next steps run, the run completes.
2. One retry starts exactly one cloud agent.
3. A run whose later step lacks setup does not start, and the answer names the correction.
4. When the initiator loses `playbooks:run`, the initiator cannot retry, and a Playbook admin with current `playbooks:admin` can retry and becomes the acting user while `initiator_user_id` stays unchanged.

Tests: `tests/integration/playbook-run-recovery.integration.test.ts`.

**Limits**: Retry accepts only the newest step row, which matters for parallel arms. The start check also refuses a run whose blocked step is on a branch that the run would not take. A build whose step waits stays open until Retry or cancel. A chat or gate already waiting on a person who lost access is not `failed_retryable`, so Retry cannot take it over.

## Part 2: Agent log and status

Depends on: nothing.

`GET /api/playbooks/runs/:runId/steps/:stepRunId/cloud-agent/stream` needs `playbooks:view` and finds the agent through the run and its project. My Work sessions and messages to the agent stay limited to the author. The step takes Queued, Working, and Finished from the stored agent run status.

**Acceptance criteria**: tests cover the author, another permitted viewer, a user without access, a user from another project, and a working agent with no events. See `tests/integration/playbook-cloud-agent-log.integration.test.ts`.

**Limits**: the server checks access when the stream connects, not while it is open. It does not check the viewer's `my-work-cloud-agent` flag for reading.

## Part 3: Approval and document size

Depends on: Part 1 for gate behavior.

- `intake` now uses `reviewByInitiator`. The chat stays open until the person approves the exact issues or asks for changes.
- The gate option `acceptInitiatorReview` completes a gate when it has no approver pool and the run initiator approved the step before it. The gate still exists, so no external write can happen without an approval. A gate with a pool still asks.
- `qa` is an `interactive-agent` with `reviewByInitiator` and plain Markdown output, so `${steps.qa.output}` keeps working.
- The two 24,000-character limits are gone. One limit of 100,000 characters applies to the whole package. A new turn receives at most 120,000 characters of transcript (`MAX_TRANSCRIPT_CHARS`), and a longer message would lose its start without notice. The error tells the author to split the change. This also loosens the limit for existing versions.

**Acceptance criteria**: `tests/integration/playbook-initiator-review.integration.test.ts` and `playbook-requirement-to-pr.integration.test.ts`.

**Deferred**: pass documents by reference if a team needs more than 100,000 characters.

## Part 4: Agent-step integration operations, template installation, and publish checks

Depends on: Part 3 for the template version.

### Replacing both retired `connector` steps

Built-in agent MCP capabilities are only `repository-read-only` (read) and `ado-skills` (write, always refused). Autonomous agents run on the V2 document worker, which has no channel to App Service tools.

To replace `issues` and `pr-evidence` without losing any guarantee, Apex adds a generic `connectorOperation` option on `cursor-agent` (`playbookSteps/connectorOperation.ts`, `agentConnectorOperation.ts`, migration `20261231143000_playbook-step-connector-result.sql`). Apex runs the operation on the server before the agent starts and stores its response in `playbook_step_runs.connector_result`. The model cannot skip, repeat, or claim it.

- **`issues`**: `cursor-agent` with `create-issue-set` (read-only profile, `claude-sonnet-4-6`, Brief, short read-only file search). Publish checks require an approval gate before the step, and run time requires the latest upstream gate to be `approved`. Current `playbooks:run` is checked by the engine before the step. Stored operation keys and receipts stop duplicates; an unknown write result looks up existing issues before another write. Writes are limited to the project's default repository. Typed `issueNumber`, `issueUrl`, and `issueLinks` come from the stored operation result, not from model text. Because the step performs a write, a temporary agent failure needs a manual Retry (no automatic retry), and Retry does not create a second issue.
- **`pr-review` (merges `pr-evidence`)**: `cursor-agent` with `get-pull-request-review-input` (`readHeadCommit: true`, Fresh, read-only, no `repositoryRef`). Keeps typed `headSha`, `truncated`, and `result`, the exact comparison of the PR with the approved documents, and document restore in server code before the agent starts. The agent reads the pinned `headSha`.
- **Existing versions**: the `connector` adapter stays intact so published versions that contain `connector` steps still run.
- **Template version**: stays at 10 (not yet shipped to production).

Tests: `tests/integration/playbook-agent-operation.integration.test.ts` and `src/client/components/__tests__/PlaybookAgentOperationField.test.tsx`.

### Installation, canvas, and publish checks

| Fault / Check | Result |
| --- | --- |
| Templates name branch paths (`file`, `stop`). The canvas expected the target step id. The first edit of an installed template replaced the branch edges with edges to steps that do not exist | Fixed in `src/client/utils/playbookCanvasGraph.ts` |
| Steps of a new or updated template had no saved position and overlapped | Fixed: the canvas lays them out |
| `pr-review` read `truncated`, which the connector left out when it was false | Fixed in `connectorAdapter.ts` |
| Rebuilding React Flow nodes on the canvas could drop measured sizes and leave steps or arrows hidden after a reload | Fixed in `src/client/components/PlaybookCanvas.tsx` |
| Publish checks | Publish now refuses unconnected steps (`kind: 'unconnected'`), duplicate step ids, edges to missing steps, and malformed `${...}` references with a message that names the step. Drafts can still be saved. Existing published versions still run. |
| Missing project setup | Missing repository, cloud delivery, or interview profile setup is returned as `setup` by `/graph/validate` and shown separately on the canvas ("Project setup to complete"), not as a template error. Publish returns 409 `PLAYBOOK_SETUP_REQUIRED` with `gaps` and `nodeId`. |
| Step palette check | No shipped template uses `connector`. Two templates Apex starts itself (`core-interview` uses `interview`, `build-from-prompt` uses `interview` and `build`) are the only exceptions to palette-addable step types. |

Tests: `tests/integration/playbook-template-install.integration.test.ts`, `src/server/__tests__/playbookGraphIssues.test.ts`, `src/client/components/__tests__/PlaybookIssueSummary.test.tsx`, and `tests/e2e/specs/playbook-template-publish.spec.ts`.

## Part 5: Run context, models, and cost

Depends on: Parts 1 and 3. The `playbook-run-context` feature flag is removed (migration `20261231141000_…`); every new run gets a run context.

### Design

The run context is a feature of the Playbook engine. It works for every Playbook, with no repository, one, or several.

1. **Start.** Apex creates one `playbook_run_contexts` row as each run starts. It pins one commit for each repository configured for the project. With no repository, the pin list is empty.
2. **Before an agent step.** For `cursor-agent` and `interactive-agent`, the engine builds the context while it prepares the step. Authors do not connect anything.
3. **Brief or Fresh.** The author sets `runContext` on the step. Brief gives the agent the shared notes. Fresh gives only the prompt and the note sections that `runContextInputs` names, by default none. Both read the pinned commit, unless the step sets `repositoryRef`. An agent that runs without the V2 worker has tools that read the project branch, not the pin. Its prompt says so.
4. **After an agent step.** Apex adds the step's facts with sources, decisions, test commands, open questions, and the files it read. The agent reports the first four in a `<run-context>` block at the end of its reply. Apex removes the block before any person, output, or later prompt sees it. Apex takes the files from the recorded tool calls.
5. **Size.** The notes in a prompt hold at most 12,000 characters. Decisions and open questions go in first, files last. The prompt says what was left out, and `playbook_step_metrics.context_omitted` stores it. The full notes stay in the database.
6. **Permission.** The engine checks the current acting user before it builds the context, and an interactive step checks its assignee before it opens a chat or starts a turn. Pins and files of a repository that the project no longer uses are not shown.
7. **Other steps** (gates, connectors, branches, notices, cloud agents) receive no context.

A step in an existing published version with no `runContext` value behaves as it did before.

`agent-task` is not a step type in this code. A new agent step type joins when its entry in `playbookSteps/registry.ts` sets `takesRunContext`.

### Choices made for the user

| Choice | Alternative |
| --- | --- |
| The agent reports facts in a block that Apex removes | A second model call that summarizes each step. It costs more and can add errors |
| Collection runs before the next agent step and each time the run advances, and can repeat safely | Collect in the completion transaction. It would hold a transaction open while reading files |
| A block that is missing or not valid never fails a step. The notes say that the step sent no report | Fail the step. A person would have to retry good work |
| 12,000 characters, about 3,000 tokens | A larger limit carries more but adds cost to each step |
| Each turn of a chat gets the notes again | Only the first turn. A new worker would not have them |
| A repository listed on two branches uses the branch of the default project setting | One pin for each branch. This breaks "one commit per repository" |
| A pin that fails at the start is tried again before the first step that needs it. A second failure, or a chat that cannot store its pin, stops that step, and Retry works | Refuse to start the run |
| Cloud agents get no context | Add them later. Delivery receives approved documents already |
| New agent steps on the canvas start as Brief | Leave them empty. Authors would then miss the feature |

### Cost records and hourly allocation

Confirmed in code:

1. Delivery cost is not known when the SDK reports no usage. Apex guessed the tokens from the prompt and the result. The run page now shows such a cost as unknown. The total leaves it out and says "at least". A cost that comes from exact tokens but not from a price row, or from the hourly allocation, shows as estimated.
2. The run total took the best label of any step, so one computed cost hid an estimated one. It now takes the weakest label.
3. The token total left out cache writes, the most expensive cache class. Two steps could show the same tokens and different costs. The total now includes them.
4. **Price-weighted hourly allocation** (`aiCostAllocationService.ts`). Each run's share of the hour's Cursor bill is weighted by its estimated price: `inputTokens * inputPrice + outputTokens * outputPrice + cacheReadTokens * cacheReadPrice + cacheWriteTokens * cacheWritePrice` for that run's model.
   - **Price source**: `ai_pricing` table (provider `cursor`) via `lookupPricing()` in `aiUsageService.ts` (exact model id, then one hyphen suffix removed, effective at the hour). `input_tokens` does not include cache tokens.
   - **Fallback**: a model with no stored price uses the average of all stored Cursor prices per token kind. If no price is stored or all weights are zero, allocation falls back to raw tokens (all four kinds), then equal shares.
   - **Count**: `runCostAllocation()` returns `{ events, missingPriceEvents }` and logs the count for each hour.
   - **Exact total**: computed in whole units of `1e-8` USD; the largest weight takes the remainder; one transaction per hour.
   - **New allocations only**: only hours with bill rows ingested in the last 3 hours are split (billing sync looks back 2 hours). Historical rows are not rewritten. Also fixes a late-pass overwrite fault and an exact-on-the-hour double-count (`lte` to `lt`).

Tests: `tests/integration/ai-cost-allocation.integration.test.ts`.

### Cost warning and limits

Removed per user decision (migration `20261231140000_…`). There is no author cost warning, no hard limit, and no $5 target. The honest unknown / "at least" cost display and the measurements route remain.

### Models in the template

Only models in `src/client/config/models.ts` are named.

| Step | Model | Reason |
| --- | --- | --- |
| `intake` | `claude-sonnet-4-6` | Short questions and a brief that the person approves |
| `issues` | `claude-sonnet-4-6` | Short read-only check after server-side issue creation |
| `spec`, `plan` | Project default | An error here spreads to all later work |
| `qa` | `claude-sonnet-4-6` | Structured mapping of criteria to tests. A person approves it and the PR review checks it |
| `deliver` | Project cloud agent default | It writes the code |
| `pr-review` | Project default | It is the last independent check |

The project default was `claude-opus-5-6` in the production run. No supported model in the list is stronger, so naming one would lower quality.

### Shorter path for small changes (Deferred)

Deferred by user decision. A branch ends the main path: its arms cannot join again (`chainWorkflow` in `runtime.ts`). A combined spec and plan step would need a second copy of `qa`, `deliver`, `pr-review`, and the notices, and two copies of a delivery path will drift apart. Revisit if the engine adds branch-arm joins.

### Measurement

`playbook_step_metrics` stores, for each finished agent step: context mode and size, what was left out, files read, files that an earlier step had read, and agent time. `GET /api/playbooks/runs/:runId/measurements` adds the recorded cost and `hasRunContext` (`false` for runs from before run contexts). Compare before-and-after runs against runs from before this release, or compare Brief steps against Fresh steps. No saving is claimed.

### Acceptance criteria

1. Step with no `runContext` value: prompts and commits are as before.
2. Brief: the next step gets facts, decisions, test commands, open questions, and files.
3. Fresh: the step gets only the selected sections.
4. No repository: the run works with an empty pin list and still carries notes.
5. Several repositories: one pin for each, and later steps use the same commit after the branch moves.
6. Notes over the limit: the prompt and the metrics name what was left out.
7. Permission removed during a run: the step stops, and no context reaches an agent.
8. Two runs, or two projects, never share notes.

Tests: `tests/integration/playbook-run-context.integration.test.ts`, `src/server/__tests__/playbookRunContextNotes.test.ts`, `playbookRunUsageService.test.ts`, `playbookAgentTaskDispatch.test.ts`, and `src/client/components/__tests__/PlaybookRunContextField.test.tsx`.

## Work in the IDE with the user

These steps need production access. Do them after deployment.

1. **Run record.** Read the engine record and rows of the production run to confirm or reject the inferred finding. Read only.
2. **`qa` price.** For the run's `ai_usage_events` rows, compare `cost_source`, `token_source`, all four token columns, and the hour bucket of `qa` and `spec`.
3. **Installed template copies.** Find each copy of `agent-skills-to-pr`. Compare its draft with the version it came from, because an update replaces the draft graph. Show the list and the differences. Wait for approval. Then update and publish each approved copy.
4. **Before-and-after comparison.** Compare new runs (with run context, or Brief vs. Fresh) against runs from before this release on cost, agent time, and repeated reads.
5. **PR #373.** It did not get its Playbook review. Decide with the user how to review it.

## Deferred items

- **Branch arms that join again**: deferred. Needed before adding a shorter spec+plan path for small changes without duplicating the delivery tail.
- **Documents over 100,000 characters**: deferred. Pass documents by reference if a team needs more than 100,000 characters.
