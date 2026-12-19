---
name: Playbook Product Expansion — Part 4
overview: Next-phase architecture and phased roadmap covering a dedicated Run Console, interactive dashboard canvas, split concurrency pools with burst queueing, dedicated Azure DevOps service identity, built-in agent connectors and project MCPs, stored AI playbook overviews, AI subgraph planning, structured subgraph loops, two-way bot/configurable notifications, and a zero-bloat cross-team Playbook Showcase.
status: proposed
part: 4
requires:
  - design-docs/playbook-epic-1-phase-0.plan.md
  - design-docs/playbook-product-expansion.plan.md
  - design-docs/playbook-product-expansion-part-2.plan.md
  - design-docs/playbooks-part-3-skill-library.prd.md
scope:
  - Dedicated Run Console separating runtime execution from the authoring canvas (Item #1)
  - Cross-team Playbook Showcase, Agent Home spotlight, contextual module pills, and broader read-only discovery (Item #2)
  - Structured single-entry single-exit (SESE) subgraph loops for foreach and until (Item #3)
  - Actionable Teams Adaptive Cards, Teams reply routing to interactive steps, and in-app bell quick actions (Item #4)
  - Two-layer notification routing: per-playbook lifecycle rules (direct-message recipients in v1) and user preferences with per-playbook mute (Item #5)
  - Retiring visible connector nodes into built-in agent capabilities while preserving deterministic apex-action steps (Item #6)
  - Attaching project MCP servers and internal Apex MCPs to Playbook Agent steps with read/write gate enforcement (Item #7)
  - Dedicated Azure DevOps identity for Apex (Entra Managed Identity primary, Service User fallback) with provenance footers (Item #8)
  - Publish-time AI playbook overview stored once per immutable version (Item #9)
  - Prompt-to-subgraph AI planner replacing regex step recommendations with validated canvas previews (Item #10)
  - Interactive live canvas on PlaybookDashboardPage with per-step active/failure badges and click-to-inspect (Item #11)
  - Split active-AI vs. human-gate suspension caps plus a per-project FIFO burst admission queue (Item #12)
out_of_scope:
  - Arbitrary backward edges (unstructured graph cycles) on the canvas
  - Removing PlaybookSpendPolicy or bypassing approval gates for external writes
  - Policy defaults or database connections inside V2 worker containers
  - Unsolicited blocking promotional modals inside unrelated product views
---

# Playbook Product Expansion — Part 4: Operations, Intelligence, and Scale

Parts 1 through 3 built the Playbook engine wrapper, immutable versioned graphs, step registry, triggers, templates, deterministic actions, connectors, and project Skill Library. Part 4 addresses twelve operational, authoring, integration, scale, and adoption gaps surfaced from real usage.

---

## 1. Feedback Traceability & Baseline Codebase Audit

Every design choice in this document is grounded in an audit of the current Playbooks implementation:

1. **Item #1 — Separate UI for viewing and managing runtime (`WS-1`, Wave 1)**
   * *Today:* `/playbooks/runs/:runId` (`src/client/components/PlaybookLiveRunPage.tsx`) mounts the full authoring `PlaybookCanvas` in read-only mode with `PlaybookLiveStepPanel` and `PlaybookGateReviewPanel` layered over the graph, while `/playbooks?view=runs` (`PlaybookStatusView.tsx`) is a flat list.
   * *Change:* Replace the canvas-first run view with a two-pane **Run Console** built for execution timelines, live logs, artifacts, and gate decisions, keeping the graph as an optional toggle.
2. **Item #2 — Make Playbooks attractive and marketable without bloat (`WS-8`, Wave 4)**
   * *Today:* `playbooks:view` defaults to Platform Admins only (`rbac-governance.mdc`), and `PlaybookTemplateGallery` lives exclusively inside `/playbooks`.
   * *Change:* Broaden `playbooks:view` to project `admin` and `member` roles (still gated by project Menu Visibility), add a dismissible **How Teams Use Playbooks** spotlight on `AgentHome.tsx` backed by cross-project run stats, and place subtle contextual **Automate** pills on relevant workflows (Approved PRDs, Releases, Prod Support). No unsolicited popups.
3. **Item #3 — Looping capabilities (`WS-6`, Wave 3)**
   * *Today:* `foreach` and `until` already exist (`src/server/services/playbookSteps/loopAdapters.ts`, `playbookLoopCursor.ts`), unrolling iterations as `stepId#1`, `stepId#2`. However, `owningLoop` restricts the body to a strictly linear single-edge chain, the canvas renders no loop boundary, and `findCycle` (`playbookGuardService.ts`) bans graph back-edges.
   * *Change:* Upgrade `foreach` and `until` into visual **Single-Entry Single-Exit (SESE) Loop Blocks** paired with a `loop-end` boundary node so multi-step subgraphs (including `branch`/`join` and `approval-gate`) can repeat up to `maxIterations` while keeping the graph acyclic.
4. **Item #4 — Respond to Apex bot notifications (`WS-7`, Wave 3)**
   * *Today:* `src/server/services/teamsBotService.ts` runs a two-way Bot Framework `CloudAdapter` (`handleIncoming`), receives incoming `message` activities with the user's Entra `aadObjectId`, saves `teamsConversationReferences`, and discards the reply payload. `buildAdaptiveCard` only renders `Action.OpenUrl`.
   * *Change:* Add signed Adaptive Card `Action.Submit` controls (`Approve` / `Reject` + comment) for `approval-gate` notifications in Teams and in-app `NotificationCenter`, and route Teams thread text replies to suspended `interactive_agent` steps.
5. **Item #5 — Configurable notifications (`WS-7`, Wave 3)**
   * *Today:* `executeNotifyStep` (`src/server/services/playbookSteps/notifyAdapter.ts`) targets a single `recipientUserId` (defaulting to `initiatorUserId`) and hardcodes `type: 'background'`. Users only have 4 coarse global toggles (`system`, `ai`, `user-action`, `background`).
   * *Change:* Add per-playbook lifecycle notification rules (events, group/user/channel targets) and granular per-user Playbook notification preferences (*Action Required* vs. *Status Updates* per channel, plus per-playbook mute/watch).
6. **Item #6 — Make connectors built-in and invisible on the canvas (`WS-4`, Wave 2)**
   * *Today:* Authors drop `connector` nodes (`azure-devops`, `github`, `teams`, `azure` in `src/shared/types/playbookConnectors.ts`) onto the canvas to read or write external systems.
   * *Change:* Mark `connector` as `addable: false` in the step palette (preserving execution of existing published versions), expose ADO/GitHub/Azure/Teams as built-in capabilities on `cursor-agent` steps, and retain deterministic `apex-action` steps for fast zero-token operations.
7. **Item #7 — MCPs for Playbooks (`WS-4`, Wave 2)**
   * *Today:* `assertCursorAgentsUseReadOnlyMcp` (`src/server/services/playbookMcpCapabilityService.ts`) rejects every `cursor-agent` profile except `'repository-read-only'`, blocking both internal Apex MCPs (`src/server/mcp/*`) and project-configured external MCPs (`McpServersView.tsx` — Clerk, Pendo, SendGrid, custom OpenAPI/MCP).
   * *Change:* Mount project-enabled MCPs (external and internal) automatically in read mode on `cursor-agent` steps with optional per-step scoping; enabling external writes on an Agent step marks that node `leaves-apex` and enforces an upstream `approval-gate`.
8. **Item #8 — Create new ADO user for Apex (`WS-3`, Wave 1)**
   * *Today:* `adoConnectorOperations.ts` and `AzureDevOpsService` share a single `ADO_PAT` env var, and `cloudAgentAdapter.ts` (`playbookAuthorId`) passes `playbookDefinitions.createdBy` as `pullRequestAuthorId` so PRs open under a human's personal account.
   * *Change:* Authenticate ADO API and Git operations through a dedicated **Apex Service Identity** (Entra Managed Identity / Service Principal added to ADO as primary path; Entra Service User + Key Vault PAT as IT fallback), remove human PR impersonation, and append a structured provenance footer naming the Playbook version, run ID, and initiator.
9. **Item #9 — Stored AI-generated Playbook overview (`WS-5`, Wave 2)**
   * *Today:* `playbook_definitions` only holds a manual `description`, and nothing summarizes what a published graph does, touches, or requires.
   * *Change:* Generate a structured AI overview **once on Publish** and store it in `playbook_version_overviews` keyed to the immutable `version_id` (plus an on-demand hash-cached preview for unpublished drafts).
10. **Item #10 — Fix "Suggest steps" for complex workflows (`WS-5`, Wave 2)**
    * *Today:* `recommendPlaybookSteps` (`src/server/services/playbookRecommenderService.ts`) runs 8 hardcoded regexes and never calls an AI model, inspects the canvas graph, or wires bindings.
    * *Change:* Replace regex matching with an LLM **Prompt-to-Subgraph Planner** grounded in the step registry, project Skill Library, enabled MCPs, and current draft graph, validated by `collectGraphIssues` and rendered on the canvas with Accept / Refine / Undo.
11. **Item #11 — Interactive live canvas on the manage/dashboard page (`WS-1`, Wave 3)**
    * *Today:* `/playbooks/:id` (`PlaybookDashboardPage.tsx`) renders a static numbered list (`FlowOutline`).
    * *Change:* Replace `FlowOutline` on `/playbooks/:id` with an interactive read-only `PlaybookCanvas` displaying live active-run counts, 14-day step failure badges, average duration, and click-to-filter / click-to-jump into the Run Console.
12. **Item #12 — Max concurrency of runs research & scaling (`WS-2`, Wave 1)**
    * *Today:* `PLAYBOOK_GUARD_LIMITS.maxActiveRunsPerProject = 5` (`src/shared/types/playbook.ts`) was an illustrative Phase 0 placeholder (`TBI-023`) paired with `ENGINE_POOL_MAX = 5` (`engineConfig.ts`) and `DB_POOL_MAX = 5` (`src/server/db.ts`). Worse, `suspendStepRun` (`stepRuns.ts`) flips runs executing `cursor-agent` and `cloud-agent` steps into `status = 'suspended'`, forcing active AI steps to share `maxSuspendedRunsPerProject = 20` with idle human `approval-gate` pauses while rejecting simultaneous webhook bursts above 5.
    * *Change:* Keep DB pools at `5` per App Service replica, add a per-project FIFO **Burst Admission Queue** (`queued` status) so simultaneous starts wait instead of failing, and split suspension caps into **Active Worker/AI Runs** (default `20`/project, admin-tunable) versus **Human-Waiting Checkpoints** (default `100`/project).

---

## 2. Phased Delivery Waves & Feature Flags

No Part 4 work ships behind a feature flag. Waves 1 through 4 ship as plain behavior, per direction from the product owner. Flags that earlier drafts named were removed: `playbook-agent-capabilities`, `playbook-ai-authoring`, and `playbook-dashboard-live-canvas`. No flag rows were created in Platform Admin, so nothing needs deleting there.

### Wave 1 — Operations Console, Concurrency & Identity Foundation
* **Items covered:** #1 (Run Console), #12 (Concurrency & Burst Queue), #8 (Dedicated Apex ADO Identity)
* **Feature flags:** None. The Run Console, concurrency changes, and ADO identity ship without flags.
* **Why first:** Stabilizes runtime operations, removes the 5-run burst cliff and 20-gate starvation bottleneck before adoption grows, and stops attributing automated comments/PRs to individual employees.

### Wave 2 — Agent Capabilities, MCPs & Authoring Intelligence
* **Items covered:** #6 (Built-in Connectors), #7 (MCPs for Playbooks), #9 (Stored AI Overview), #10 (Prompt-to-Subgraph Planner)
* **Feature flags:** None. Connector retirement, the publish overview, and the subgraph planner ship without flags.
* **Why second:** Simplifies how Playbooks are built before complex loops and broad cross-team marketing land. Templates authored after Wave 2 already use inherent agent capabilities instead of legacy `connector` nodes, and every newly published version automatically receives its stored AI overview (which Wave 4's Showcase displays).

### Wave 3 — Live Dashboard Canvas, Subgraph Loops & Actionable Notifications
* **Items covered:** #11 (Dashboard Live Canvas), #3 (Structured Subgraph Loops), #4 (Bot & Bell Replies), #5 (Two-Layer Notification Config)
* **Feature flags:** None. The live dashboard canvas, subgraph loops, and actionable notifications ship without flags.
* **Why third:** Builds directly on Wave 1's Run Console (dashboard canvas nodes deep-link into the Run Console; loop iterations render cleanly in the Run Console's tree) and Wave 2's planner (the AI planner can emit structured loop blocks).

### Wave 4 — Cross-Team Showcase & Zero-Bloat Adoption
* **Items covered:** #2 (Showcase, Agent Home Spotlight, Contextual Module Pills, Read-Only RBAC Expansion)
* **Feature flags:** None. The showcase ships without a flag.
* **Why fourth:** Showcases Playbooks to every team only *after* runs are clean to operate (Wave 1), easy to author with MCPs and AI summaries (Wave 2), and quiet/actionable in Teams (Wave 3).

---

## 3. Detailed Workstream Architecture

### WS-1: Dedicated Run Console & Interactive Dashboard Canvas (Items #1, #11)

#### 3.1.1 Dedicated Run Console (`PlaybookRunConsolePage.tsx`)
`/playbooks/runs/:runId` renders `PlaybookRunConsolePage` (`src/client/components/PlaybookRunConsolePage.tsx`) in place of the old live page, which mounted the full `PlaybookCanvas` as the primary surface. No feature flag (Wave 1).

**Built in this branch:** the header, the step timeline, the workspace, the waiting banner, and the on-demand flow map. The workspace is `PlaybookLiveStepPanel` in a new `inline` mode, so the gate decision, the agent chat, and the log and input and output tabs are the same ones the floating panel used. Focus rules live in `playbookRunConsoleModel.ts`.

**Deferred:** loop-pass and parallel-arm grouping (no loop or parallel steps exist until Waves 2 and 3), a separate "Inputs & Resolved Bindings" tab, and the summary popover on graph click (a click selects the step).

* **Top Run Header:**
  * Breadcrumb (`Playbooks / {Definition Name} / Run #{shortId}`), version badge (`v{N}`), run status pill (the real run statuses: `queued`, `running`, `suspended`, `completed`, `failed`, `cancelled`, `expired`), initiator, elapsed duration, and `PlaybookRunActions` (`Cancel run`, `Retry failed step`).
  * **View Graph Toggle:** Secondary button (`Show flow map`) that opens a collapsible top strip or right-hand sheet rendering the read-only `PlaybookCanvas` for spatial orientation without obscuring logs or gates.
* **Left Pane — Execution Timeline Tree (320 px, resizable):**
  * Renders steps in topological execution order rather than 2D canvas coordinates.
  * Groups **parallel arms** under their split/join pair and groups **loop passes** (`Pass 1`, `Pass 2`, … from `stepId#k`) under a collapsible loop header so 10 loop iterations never flood the list.
  * Auto-focuses the step currently needing attention (`approval-gate` waiting, `interactive_agent` waiting, `running` agent, or `failed_retryable` step), matching the attention priority already established in `PlaybookLiveRunPage.tsx`.
* **Right Pane — Step Execution Workspace:**
  * **Action Banner (when suspended on human input):** Renders `PlaybookGateReviewPanel` inline at the top of the workspace (with full markdown diff/report from `playbookApprovalReport.ts`) or embeds `AgentHarnessPanel` (`useAgentChatSession`) when suspended on an `interactive_agent` / `interview` step.
  * **Tabs:**
    1. **Activity & Live Output:** Streams live agent phase/tool progress (`playbookStepActivityService.ts`) and formatted markdown report output.
    2. **Inputs & Resolved Bindings:** Shows resolved step parameters alongside the `${steps.*}` bindings that produced them.
    3. **Raw Output & Metadata:** Loads full step output via `playbookStepOutputStore`, timestamps, deadlines (`expiresAt`), linked ADO work item / PR links, and agent run ID.

#### 3.1.2 Interactive Live Canvas on `/playbooks/:id` (`PlaybookDashboardPage.tsx`)
On `PlaybookDashboardPage`, replace the static numbered `FlowOutline` list with `PlaybookInteractiveOverviewCanvas`:

* **Read-Only Pan/Zoom Canvas with Telemetry Overlay:**
  * Uses the published version's saved layout (`usePlaybookVersionLayout`, falling back to `layoutPlaybookGraph`).
  * **Live Node Badges** computed from a lightweight server rollup (`GET /api/playbooks/definitions/:id/step-telemetry?project=...&days=14`):
    * Pulsing accent badge (`--glow-accent` under neon themes) when `activeCount > 0` (e.g., `2 running` or `1 waiting approval`).
    * Error rate chip when a step failed or expired in the window (e.g., `12% fail`).
    * Median duration subtitle on hover (`~1m 40s`).
* **Interactive Selection:**
  * Clicking a node highlights it, opens a compact summary popover (step config summary, tools/MCPs mounted, 14-day pass/fail count, average duration), filters the `PlaybookRunList` below to runs currently at or failed on that step, and provides a 1-click **Open active run in Console** link when runs are parked there.
* **Landing Cards (`/playbooks` — `PlaybooksManagePage.tsx`):**
  * Keep `/playbooks` fast and uncluttered (`FlowGlyphs` + `RunRibbon` + stored AI 1-line tagline from `WS-5`), avoiding heavy canvas mounts per card in a 20-card grid.

---

### WS-2: Concurrency Scaling & Burst Admission Queue (Item #12)

**Status (built on `feat/playbooks-part-4-wave-1`):**
* Counters: `transitioning` (running runs) capped at `5`; `aiParked` and running runs share a cap of `20`; `humanParked` capped at `100`, checked when a human step parks (`assertHumanParkCapacity`). AI parks are never refused, because the run already holds a slot.
* Queue: a start that finds no room is inserted as `queued` with `queued_at`, up to `50` queued runs per project. Admission and the insert share one transaction under `pg_advisory_xact_lock(hashtext('playbook-admission:' + project))`.
* Drain: `drainQueuedRuns` promotes the oldest queued run, one per transaction, while capacity allows. It runs right after a queued start (so the start can happen in the same request), and once per reconciliation pass before the advance step. Queued runs past `2 hours` move to `expired`.
* Cancel works from `queued`. Cancelling clears `queued_at`, which the check constraint needs.
* `startedAt` is set when the run starts, so queue wait does not count toward run duration.
* Built: per-project overrides (`project_playbook_limits`, migration `20261209110000`, not run yet). `GET` and `PUT /api/playbooks/limits` read and set them. Overrides apply to the active cap, the human ceiling, and the queue cap. The transitioning cap stays global.
* Built: a run that completes, fails, or is cancelled starts the oldest queued run for its project at once (fire-and-forget; one check query when nothing is queued). Expiry stays on the sweep, which is the backstop for every path.
* Accepted gap: a run that resumes after a park is not admission-checked, so it can briefly push `running` over `5`. The resume is one engine tick, so the pool impact is small. `build.promoted` still fires at queue time. `active-run-cap` is no longer raised; the kind stays in the union so existing branches still compile.

**Implementation findings (added before coding, from reading the start path):**
1. **Suspension reason is not stored on the run.** `playbook_runs.status` becomes `suspended` for every reason. The reason comes from the parked step's type (`suspendReasonForStep` in `playbookSteps/registry.ts`). Counting AI parks separately from human parks needs a join from open `playbook_step_runs` rows to their step types. It cannot be a filter on `playbook_runs`.
2. **`startRun` callers expect a run that has started.** `routes/playbooks.ts` returns the result with HTTP 201. `buildOrchestrator/promote.ts` writes a `build.promoted` event right after `startRun`, so a queued run would report promotion before it runs. `designDocValidationPlaybookService.ts` dedupes with `findActiveCanonicalRun`, which must also treat `queued` as active, or a second validation can start while the first waits.
3. **The return type changes.** `StartRunResult.status` is narrowed to `'running'` today. A queued start returns `'queued'`. Callers must handle that status.
4. **Drain timing.** The reconciliation sweep (`playbookReconciliationScheduler`, every 48 to 60 seconds with jitter) is the safe baseline. Draining immediately on a terminal transition is an optimization, and it needs a hook in the engine runtime.

#### 3.2.1 Why `5` Was Chosen & What Actually Bottlenecks Today
1. **Database Connection Budget:** `src/server/db.ts` caps App Service's main `pg.Pool` at `DB_POOL_MAX = 5` per replica, and `src/server/services/playbookEngine/engineConfig.ts` caps Mastra's `playbook_engine` pool at `ENGINE_POOL_MAX = 5` per replica so staging + production slots never exhaust Azure PostgreSQL `max_connections`.
2. **Engine Tick Duration vs. Run Duration:** Synchronous steps (`branch`, `join`, `notify`, `apex-action`) and agent dispatch (`cursorAgentAdapter.ts`) finish in `< 100 ms` and release their DB connections immediately. Long-running work happens out-of-process on V2 workers via Azure Service Bus (`ai-runs-worker.tf`).
3. **Current Conflation Bug:** `suspendStepRun` (`src/server/services/playbookSteps/stepRuns.ts`) transitions `playbookRuns.status` to `'suspended'` for **all** `PlaybookSuspendReason` values (`approval_gate`, `interview`, `interactive_agent`, `agent_run`, `build`). Consequently:
   * `maxActiveRunsPerProject = 5` only throttles simultaneous `< 100 ms` step transitions — yet when 6 webhook triggers arrive together, the 6th fails permanently with `active-run-cap` instead of waiting 100 ms!
   * Meanwhile, active AI steps (`agent_run`, `build`) compete for the same `maxSuspendedRunsPerProject = 20` slots as human `approval_gate`s sitting untouched for days.

#### 3.2.2 Three-Tier Concurrency & Burst Queue Architecture
Keep `DB_POOL_MAX = 5` and `ENGINE_POOL_MAX = 5` unchanged, and split Playbook concurrency into three independent, deterministic guards:

1. **Tier 1 — Per-Project Burst Admission Queue (`status = 'queued'`):**
   * Add `'queued'` to `PLAYBOOK_RUN_STATUSES`.
   * Keep synchronous engine transitions bounded at `maxTransitioningRunsPerProject = 5` (protecting `ENGINE_POOL_MAX = 5`).
   * When `startRun` sees either `running >= 5` or the project's Active Execution Pool (Tier 2) full, instead of throwing `active-run-cap` immediately, `startRun` inserts the `playbook_runs` row with `status = 'queued'` and `queued_at = NOW()` — up to `maxQueuedRunsPerProject` (default `50`; above `50`, reject with `queue-cap-exceeded`).
   * **Queue Drain Triggers:** Whenever a run suspends on a human gate, completes, fails, cancels, or during the reconciliation sweep (48 to 60 seconds), and right after a queued start, an advisory-locked drain (`pg_advisory_xact_lock(hashtext('playbook-admission:' + project))`) promotes the oldest `'queued'` runs in FIFO order as capacity opens. Queued runs older than `queueTtlMs` (default `2 hours`) transition to `'expired'`.
2. **Tier 2 — Active Worker / AI Execution Cap (`agent_run`, `build`):**
   * Counted across `playbook_step_runs` in `status = 'suspended'` whose `suspend_reason IN ('agent_run', 'build')` (plus runs in `status = 'running'`).
   * Default raised from `5` to **`20` concurrent runs per project**, overridable per project by Platform Admins (`project_playbook_limits.max_active_execution_runs`, range `1..100`).
   * Still subject to `PlaybookSpendPolicy` admission (`playbookSpendPolicyService.ts`) and V2 Service Bus worker concurrency.
3. **Tier 3 — Human Checkpoint Ceiling (`approval_gate`, `interview`, `interactive_agent`):**
   * Counted across runs whose open suspended steps are waiting only on people (`suspend_reason IN ('approval_gate', 'interview', 'interactive_agent')`).
   * Default raised from `20` to **`100` parked runs per project** (`project_playbook_limits.max_human_waiting_runs`, range `5..500`), ensuring pending human reviews never block automated agent runs.

---

### WS-3: Dedicated Azure DevOps Identity for Apex (Item #8)

**Status (Wave 1, not pushed):** Server side is in place. `adoAuthProvider.ts` picks PAT (default), managed identity, or service principal from `ADO_AUTH_MODE`. Every ADO call site uses it, including the Cloud Agent container (`ADO_BEARER_TOKEN` in bearer mode) and the repo-read service. Apex authors Cloud Agent commits and PRs, and the initiator is added as a reviewer. `GET /api/admin/ado-identity-health` reports the identity the server uses. Terraform (`infra/ado-identity.tf`) creates a user-assigned identity named `Apex` and attaches it to the App Service, its staging slot, and the repo-read service. `ado_auth_mode` defaults to `pat`.
- Built: the provenance footer on Playbook comments, work items, the bulk backlog path (`createBacklogItemsInADO`, every created Epic, Feature, and PBI), and Cloud Agent pull request descriptions for runs started by a Playbook step (Markdown footer, found through the step's `agent_run_id`).
- Decision: the identity is named `Apex`, so ADO shows `Apex` and the health check's expected name matches. Dev and prd each create an identity named `Apex`. If both environments use one ADO organization, pick the identity by its object ID (Terraform output `ado_identity_principal_id`), not by name.
- Before switching a server to `managed_identity`, the ADO admin adds the identity (Path A steps 3 and 4). Until then `ADO_PAT` keeps working.

#### 3.3.1 Server Architecture Changes
1. **Unified ADO Credential Provider (`src/server/services/adoAuthProvider.ts`):**
   * Supports two authentication modes controlled by `ADO_AUTH_MODE` (`'managed_identity' | 'service_principal' | 'pat'`):
     * **Primary (`managed_identity` / `service_principal`):** Uses `@azure/identity` (`ManagedIdentityCredential` on Azure App Service, or `ClientSecretCredential` for dev/service-principal) to acquire bearer tokens for Azure DevOps resource `499b84ac-1321-427f-aa17-267ca6975798/.default`, caching tokens in memory until 5 minutes before expiry and sending `Authorization: Bearer <token>`. Eliminates 90-day/1-year PAT expiration outages.
     * **Fallback (`pat`):** Uses `ADO_PAT` stored in Azure Key Vault belonging to a dedicated `Apex Bot` Entra service user (never a developer's personal PAT).
   * Wire `adoAuthProvider` into both `src/server/services/azureDevOps.ts` and `src/server/services/adoConnectorOperations.ts` so every work-item edit, comment, branch lookup, and PR creation shares the same Apex identity.
2. **Remove Human Impersonation on Cloud Agent PRs (`src/server/services/playbookSteps/cloudAgentAdapter.ts`):**
   * Delete `playbookAuthorId()` and stop passing `pullRequestAuthorId: authorId` in `executeCloudAgentStep`. Cloud Agent commits (`git config user.name "Apex"`, `user.email`) and opened PRs are authored by the Apex service identity, with the playbook initiator optionally added as a PR **Reviewer** (`autoAddInitiatorAsReviewer?: boolean`, default `true`) so they still get PR review notifications without being shown as the code author.
3. **Standardized Provenance Footer (`src/server/services/playbookProvenance.ts`):**
   * Every ADO comment (`apexActionAdapter.ts`), work item created/updated by a Playbook, and PR body appends a compact, consistent provenance block:
     > `---`
     > *Automated by **Apex Playbook**: [{playbookName} v{version}]({runConsoleUrl}) · Run `{shortRunId}` · Initiated by {initiatorDisplayName}*

#### 3.3.2 Provisioning Runbook (Step-by-Step for Platform / IT Admins)

**Path A (Recommended) — Entra Managed Identity / Service Principal in Azure DevOps:**
1. **Verify Entra Connection:** In Azure DevOps → *Organization Settings* → *Microsoft Entra*, confirm the ADO organization is connected to the corporate Entra tenant.
2. **Identify or Create the Identity:**
   * On Azure App Service / Container Apps: copy the `principal_id` (Object ID) and display name (or use the User-Assigned Managed Identity `Apex` that `infra/ado-identity.tf` creates, so its display name in ADO reads **`Apex`**).
3. **Add to Azure DevOps Organization:**
   * Go to *Organization Settings* → *Users* → **Add users**.
   * Search for the Managed Identity / Service Principal name (`Apex`), select **Access level: Basic** (Stakeholder cannot access Git repos or create PRs), select target projects, and uncheck *Send email invites*.
4. **Grant Least-Privilege Project & Repo Permissions:**
   * *Boards:* Add `Apex` to each project's **Contributors** group (allows reading/creating/updating work items and posting discussion comments).
   * *Repos:* Under *Project Settings* → *Repositories* → *Security*, grant `Apex`: **Read: Allow**, **Contribute: Allow**, **Create branch: Allow**, **Contribute to pull requests: Allow**. Explicitly leave **Bypass policies when pushing: Not set / Deny** and **Force push: Deny**.
5. **Configure App Service:** Set `ADO_AUTH_MODE=managed_identity` (and `ADO_MANAGED_IDENTITY_CLIENT_ID` if user-assigned) on the App Service with `az webapp config appsettings set` or the deploy workflow. Terraform sets these on the App Service only at creation, because `ignore_changes` covers its app settings. The repo-read container gets them from Terraform. Run `GET /api/admin/ado-identity-health` to verify `authenticatedUser.providerDisplayName === "Apex"`.

**Path B (IT Fallback) — Dedicated Entra Service Account + Key Vault PAT:**
1. Create Entra user `apex-bot@<tenant-domain>` (Display Name: **`Apex`**, upload the Apex avatar icon, assign MFA exclusion via Conditional Access named-location / workload policy).
2. Add `apex-bot@<tenant-domain>` to Azure DevOps → *Organization Settings* → *Users* with **Basic** access level and the same Boards/Repos permissions as Step 4 above.
3. Sign in as `apex-bot`, create a scoped PAT (**Work Items: Read & Write**, **Code: Read & Write**, **Identity: Read** — no Admin scopes), store it in Azure Key Vault (`kv-apex-<env>`), reference it in `ADO_PAT`, and schedule a calendar/Playbook reminder 14 days before expiration.

---

### WS-4: Built-In Agent Connectors & Project MCP Integration (Items #6, #7)

#### 3.4.1 Retiring Canvas `connector` Nodes Without Breaking Published Versions
* In `src/server/services/playbookSteps/registry.ts` / `playbookStepPaletteService.ts`, set `addable: false` on the `connector` step type (the same mechanism already used for `interview` and `build`).
* Existing published versions and drafts containing `connector` nodes continue rendering on the canvas and executing via `connectorAdapter.ts` without migration breakage; drafts show a non-blocking info banner (*"External reads and writes are now built into Agent steps"*).
* **Keep `apex-action` (`addable: true`):** Deterministic steps (`create-work-item`, `create-ado-items`, `post-ado-comment`, `set-document-status`) execute in `< 100 ms` with zero LLM cost and predictable schemas, so authors still have them when AI reasoning is unnecessary.

#### 3.4.2 Unified Agent Capability & MCP Model (`cursor-agent`)
Replace the hardcoded `'repository-read-only'` check in `playbookMcpCapabilityService.ts` with a structured capability resolver:

1. **Default Read Capabilities (Zero Config, No Gate Required):**
   * Every `cursor-agent` step automatically receives **read-only** access to:
     * **Project Repository** (native repo reads / `github-repo` read MCP).
     * **Built-in Project Integrations (Read):** ADO read tools (`get-work-item`, `query-work-items`, `list-pull-requests`, `get-pull-request`, `list-branches` via `src/server/mcp/ado`) and GitHub read tools (`src/server/mcp/github`) scoped strictly to `run.project`.
     * **Project-Enabled External MCP Servers (Read):** Every usable MCP connection in `mcpServerConnectionService.ts` for that project (`clerk`, `pendo`, `sendgrid`, and custom OpenAPI/MCP servers where `readOnly: true`).
2. **Optional Per-Step Scoping in `PlaybookStepInspector.tsx`:**
   * Under an **Integrations & MCPs** accordion on `cursor-agent` steps, authors see which project integrations and MCP servers are active by default and can optionally narrow `mcpScope: 'project_default' | 'selected'` (`selectedMcpIds: string[]`) when a step should only see a subset of tools.
3. **Write Capability Toggle & Gate Enforcement (`allowExternalWrites`):**
   * Adding an explicit **`allowExternalWrites: boolean`** toggle (default `false`) on `CursorAgentStepConfig`:
     * When `false`: Only `access: 'read'` connector tools and `readOnly: true` MCP tools are mounted. `isReadOnlyCursorAgentNode` returns `true` — **no `approval-gate` required**.
     * When `true`: Unlocks project-scoped write tools (ADO work-item/comment/PR writes, GitHub issue/comment/PR/workflow writes, Teams channel notifications, and write-capable internal MCPs like `ado-skills` when selected). `isUngatedLeavesApexNode` (`playbookGuardService.ts`) treats `cursor-agent` with `allowExternalWrites: true` as **`leaves-apex`**, requiring an `approval-gate` on every inbound path at both publish time (`findUngatedLeavesApexSteps`) and execution time (`assertStepGateSatisfied`).
4. **V2 Worker No-Policy Compliance (`v2-worker-no-policy.mdc`):**
   * App Service resolves the exact list of allowed MCP server descriptors, tool schemas, read/write tool filters, and short-lived server-proxied MCP gateway URLs/tokens onto `PlaybookAgentRunPolicy` and the V2 `ExecutionSnapshot` before calling `enqueue`.
   * V2 workers never import database modules, never read `mcp_server_connections`, and never apply fallback defaults; external MCP calls route through App Service's authenticated MCP proxy (`src/server/mcp/mcpServers/`) using a run-scoped HMAC token so raw third-party credentials (`mcpServerCredentialCrypto.ts`) never leave App Service.

---

### WS-5: Stored AI Overview & Prompt-to-Subgraph Planner (Items #9, #10)

#### 3.5.1 One-Time Stored AI Playbook Overview (Item #9)
* **Lifecycle & Immutability:**
  * When `publishDraft` creates a new immutable `playbook_definition_versions` row, it inserts a companion row in `playbook_version_overviews` (`status = 'generating'`) and dispatches a lightweight V2 background run (or Bedrock structured-output call) that inspects the frozen `PlaybookGraph`, resolved step titles/configs, referenced `SKILL.md` frontmatter, triggers, and MCP/write capabilities.
  * Once written (`status = 'ready'`), the overview is **never regenerated** for that version — every viewer sees the exact same text at zero ongoing token cost.
  * For unpublished drafts in `PlaybookCanvasPage` / `PlaybookDashboardPage`, authors can click **Preview AI Overview**, which caches the result in `playbook_draft_overviews` keyed by `(definition_id, graph_sha256)`.
* **Structured Overview Schema (`PlaybookGeneratedOverview`):**
  * `tagline`: One plain-English sentence (`<= 140` chars) shown on cards and the Showcase.
  * `summary`: 2–3 sentences explaining what business problem the Playbook solves end-to-end.
  * `triggersAndInputs`: Bullet list of how it starts (manual inputs, schedules, ADO/webhook events).
  * `capabilitiesUsed`: Named skills, MCP servers, deterministic actions, and external systems read/written.
  * `governanceSummary`: Human `approval-gate` checkpoints, approver pools, and worst-case step/agent bounds.

#### 3.5.2 Prompt-to-Subgraph AI Planner (Item #10)
Replace the 8 regex rules in `src/server/services/playbookRecommenderService.ts` with a real AI graph synthesizer:

* **Context Grounding Sent to the Planner:**
  1. Addable step descriptors from `playbookStepPaletteService.ts` (including input/output JSON schemas and `leaves-apex` rules — excluding `connector` since `addable` is `false`).
  2. The project's available skills (`playbookSkillCatalogService.ts`: foundation skills + project skills with descriptions and input/output contracts).
  3. The project's usable MCP servers (`mcpServerReadService.ts`).
  4. The author's current `PlaybookGraph` and currently `selectedNodeId` (so the author can either generate a complete Playbook on an empty canvas or say *"After the investigation step, branch on severity: if high, gate and open a bug + Cloud Agent PR; otherwise post a summary notification"*).
* **Deterministic Validation & Auto-Repair Loop (Max 2 Passes):**
  * Parse the model's proposed `{ nodes, edges, connectFromNodeId }` JSON.
  * Run `collectGraphIssues` (`playbookGuardService.ts`) against the merged candidate graph: verifies registered step types, Zod `inputSchema`, `${steps.*}` ancestor bindings, join rules, loop bounds, and `findUngatedLeavesApexSteps`.
  * If validation reports issues, feed the exact `PlaybookDryRunIssue[]` list back to the model once to self-correct before returning; if any issue still remains, surface it transparently in the preview banner rather than corrupting the canvas.
* **Canvas Preview UX (`PlaybookCanvasPage.tsx`):**
  * Compute node positions with `layoutPlaybookGraph` (`elkjs`) and render proposed nodes/edges on `PlaybookCanvas` in a ghosted preview state (`data-preview="proposed"`).
  * Floating preview bar offers **Accept subgraph**, **Refine prompt** (keeps context to tweak the proposal), and **Discard / Undo**.

---

### WS-6: Structured Subgraph Loops (Item #3)

#### 3.6.1 Why SESE Loop Blocks Instead of Arbitrary Back-Edges
Allowing arbitrary backward edges (`D → B`) breaks topological sorting, invalidates ancestor binding checks (`canReach` becomes bidirectional inside cycles), makes `findUngatedLeavesApexSteps` ambiguous when a gate sits inside or before a cycle, and creates unreadable spaghetti on the canvas.

Upgrading `foreach` and `until` into **Single-Entry Single-Exit (SESE) Loop Blocks** solves multi-step subgraph looping while keeping `PlaybookGraph` a strict **DAG**:

* **Graph Representation:**
  * Add registered flow step type `loop-end` (`PLAYBOOK_UNTITLED_STEP_TYPES` includes `'loop-end'`).
  * A loop block consists of a `foreach` or `until` header node `L_start` and a matching `loop-end` node `L_end` (`config: { loopStartId: L_start.id }`).
  * **SESE Structural Guard (`assertLoopRegionsValid` in `playbookGuardService.ts`):**
    1. Every path forward from `L_start` must pass through `L_end` before reaching any node outside the loop body.
    2. No edge from outside the loop body may enter an interior node without passing through `L_start`.
    3. Nested loops are disallowed in v1 (keep reasoning and budgets predictable; clear guard message if attempted).
  * **What Can Live Inside `[L_start .. L_end]`:** Multiple sequential steps, `branch` / `join` splits, `apex-action`, `notify`, `cursor-agent`, and `approval-gate`!
* **Bindings & Exit Condition:**
  * Inside a `foreach` block (`items` array, `maxIterations: 1..20`), interior steps bind `${steps.<foreachId>.item}` and `${steps.<foreachId>.index}`.
  * Inside an `until` block (`maxIterations: 1..10`), `L_end` (or `L_start` config) evaluates `doneCondition` against outputs produced inside the current pass (`${steps.<bodyStepId>.<field>}` resolved via `preferredStepOutputs` for the current iteration index `#k`).
  * Downstream steps after `L_end` read the final iteration's outputs (or `${steps.<loopEndId>.iterations}` / collected array).
* **Budget & Gate Guards:**
  * `worstCaseAgentSteps` counts all `isAgentStepType` nodes inside `[L_start .. L_end]`, multiplies by `maxIterations`, and enforces `<= PLAYBOOK_GUARD_LIMITS.maxAgentStepsPerRun` (raised from `10` to `20` to accommodate e.g. a 2-agent *Draft → Validate* loop with `maxIterations: 5`, while per-project `PlaybookSpendPolicy` still bounds dollar spend).
  * An `approval-gate` upstream of `L_start` approves the bounded loop (`<= maxIterations`); placing an `approval-gate` *inside* the loop body requires human approval on every iteration.
* **Canvas & Run Console UX:**
  * When an author drags `For each` or `Repeat until` onto `PlaybookCanvas`, Apex automatically places the connected `[Start] → (drop steps here) → [End loop]` visual group container box (`elkjs` compound node layout).
  * In Wave 1's **Run Console**, iterations appear under a clean `Pass 1 / Pass 2 / Pass 3` segmented selector on the loop group.

---

### WS-7: Two-Way Bot Replies & Configurable Notifications (Items #4, #5)

#### 3.7.1 Actionable Bot Cards, Teams Thread Replies & In-App Quick Actions (Item #4)
1. **Actionable Teams Adaptive Cards (`src/server/services/teamsBotService.ts`):**
   * Extend `AppNotification` creation input with an optional typed `actionPayload` (`kind: 'playbook_gate' | 'playbook_interactive_turn'`).
   * For `playbook_gate` notifications, `buildAdaptiveCard` emits:
     * Gate subject, playbook name, initiator, upstream agent summary preview (truncated safely to fit Teams 28 KB payload limit), and expiration time.
     * `Input.Text` (`id: 'decisionNote'`, placeholder: *"Optional approval or rejection note…"*).
     * `Action.Submit` buttons: **Approve** (`verb: 'playbook_gate_decide'`, `decision: 'approved'`, `stepRunId`, `runId`, HMAC signature) and **Reject** (`decision: 'rejected'`), plus **Open in Run Console** (`Action.OpenUrl`).
   * **Inbound Card Action Handling (`handleIncoming`):**
     * Handle Teams `invoke` (`adaptiveCard/action`) and `message` submit payloads (`activity.value?.verb === 'playbook_gate_decide'`).
     * Verify HMAC signature, map `activity.from.aadObjectId` to Apex `userId`, verify project access and `approverPool` eligibility via `playbookGateService.ts` (identical authorization path to `POST /api/playbooks/runs/:runId/gates/:stepRunId`), record the decision, and **replace the Adaptive Card in place** (`context.updateActivity`) showing *"Approved by {DisplayName} · {timestamp}"* so nobody double-clicks a resolved gate.
2. **Text Replies to Interactive Playbook Steps in Teams:**
   * When a Playbook suspends on an `interactive_agent` step (`agentTaskChat.ts`), sending the Teams notification captures the sent Teams `activityId` into `playbook_teams_threads` (`teams_activity_id`, `user_oid`, `run_id`, `step_run_id`, `chat_thread_id`).
   * When `handleIncoming` receives `activity.type === 'message'` with plain text (`!activity.value`):
     * Look up `replyToId` (or the user's single open `interactive_agent` step in DM if unthreaded; if the user has >1 open interactive step, send a 1-click disambiguation card).
     * Verify `aadObjectId` matches the assigned user and dispatch `send` through `chatHarnessCommandHandler.ts` on `chat_thread_id`. When the agent completes its next turn or proposes output, send a follow-up Adaptive Card back to Teams (with an **Accept & Continue Playbook** button when a proposal marker is staged).
3. **In-App Bell Quick Actions (`src/client/components/NotificationCenter.tsx`):**
   * Render inline **Approve** / **Reject** buttons directly on unread `playbook_gate` rows inside the header bell dropdown so users inside Apex don't even have to leave their current page for routine gates.

#### 3.7.2 Two-Layer Notification Configurability (Item #5)
1. **Layer 1 — Author / Playbook Routing (`PlaybookNotificationsPanel.tsx` + `NotifyStepConfig`):**
   * **Per-Playbook Lifecycle Rules (`playbook_notification_rules` table):** Accessible from `PlaybookDashboardPage` and `PlaybookCanvasPage` toolbar (beside Triggers). Authors/admins configure rules for 4 lifecycle events:
     * `gate_waiting` (default: Approver Pool, In-App + Teams)
     * `run_failed` (default: Initiator + Playbook Owner, In-App + Teams)
     * `run_expired` (default: Initiator + Pending Assignee, In-App + Teams)
     * `run_completed` (default: Initiator, In-App only — off in Teams by default to cut noise!)
   * **Recipient Targets (v1, direct messages only):** `initiator`, `playbook_owner`, `specific_user`, or `project_group`. A group resolves to its members (`app_groups` and `app_group_members`, limited to the run's project). The bot sends one direct message to each member who has installed it. Members without the bot receive the in-app notification only. Channel delivery is deferred to a later phase; the v1 design does not use the server-wide `TEAMS_WEBHOOK_URL`, which cannot vary by playbook.
   * **Upgraded `notify` Step (`NotifyStepConfig`):** Expand beyond single `recipientUserId` to support `recipientKind: 'initiator' | 'owner' | 'user' | 'group'`, `groupName`, and `channels: ('in_app' | 'teams')[]`. The `teams` channel means a direct message through the bot. Each step run keeps a per-recipient delivery result, so a missing bot installation shows as a skipped recipient, not a failed step.

**Not in v1:** Per-user Teams toggles (Layer 2 uses the existing global type toggle until built), channel posts through the bot, and per-playbook webhook URLs.
2. **Layer 2 — Personal Noise Control (`ProfilePage.tsx` + Per-Playbook Mute):**
   * Split Playbook notifications from generic `background` notifications into two distinct user-facing preference rows across **In-App**, **Toast**, and **Teams**:
     1. **Playbooks — Action Required** (approval gates and interactive questions waiting on you; defaults ON for In-App, Toast, Teams).
     2. **Playbooks — Run Updates** (started, completed, failed, expired informational alerts; defaults ON for In-App, OFF for Toast/Teams unless opted in).
   * Add a **Watch / Mute notifications** bell toggle on `PlaybookDashboardPage` (`user_playbook_subscriptions`: `'watching' | 'default' | 'muted'`). Muting suppresses informational *Run Updates* for that Playbook while never hiding direct *Action Required* gates assigned to that user.

---

### WS-8: Cross-Team Playbook Showcase & Zero-Bloat Adoption (Item #2)

#### 3.8.1 Broadening Read-Only Discovery (`playbooks:view`)
* Write an RBAC migration (following `.cursor/skills/rbac-management/SKILL.md`) granting `playbooks:view` to default `admin` and `member` roles.
* Per-project **Menu Visibility** (`Platform Admin → Menu Visibility`) still controls whether Playbooks appears in a project's header, and mutating capabilities (`playbooks:run`, `playbooks:author`, `playbooks:triggers:manage`, `playbooks:admin`) remain explicitly controlled.

#### 3.8.2 Cross-Team Showcase Data & Privacy Boundary
* Extend `playbookSharedTemplateService.ts` (`PlaybookShareTemplatePanel.tsx`) so when a team shares a Playbook to the internal gallery, they can tag **Applicable Modules** (`moduleTags`: e.g., `'prd'`, `'releases'`, `'prod-support'`, `'work-board'`, `'code-review'`) and opt into **Showcase Impact Metrics**.
* Server computes aggregated, cross-project metrics **without exposing private work-item titles, logs, or other projects' source code**:
  * Stored AI `tagline` and `summary` (from `WS-5`)
  * Step count & capability chips (e.g., `GitHub`, `ADO`, `1 Approval Gate`)
  * `projectsUsingCount`, `runsLast30Days`, `successRate30d`, and `medianDurationSeconds`.

#### 3.8.3 Zero-Bloat Discovery Surfaces (No Unsolicited Popups)
1. **Dismissible Agent Home Spotlight (`PlaybookSpotlightBanner.tsx` on `AgentHome.tsx`):**
   * Compact horizontal card beneath Skill Pills showing 1–2 top cross-team Playbooks (*"Used by 3 teams · 64 runs this month — Incident Triage & Auto-PR"*), with **See how teams use Playbooks** (opens `PlaybookShowcaseModal`) and an explicit **Dismiss** button persisted per user. Never interrupts typing or auto-opens a modal.
2. **Contextual "Automate" Ghost Pills in Relevant Modules:**
   * Placed only in existing action toolbars where Playbooks directly eliminate manual toil:
     * `PrdReviewView.tsx` (when status is Approved): *Automate post-PRD setup* (`moduleTag = 'prd'`)
     * `ReleaseView.tsx` (beside Release Actions): *Release Playbooks* (`moduleTag = 'releases'`)
     * `FeatureRequestsView.tsx` / Prod Support triage toolbar: *Triage Playbooks* (`moduleTag = 'prod-support'`)
   * Clicking opens `PlaybookShowcaseModal` pre-filtered to that module:
     * If the current project already has a published Playbook tagged for that workflow and the user has `playbooks:run`, offers **Run now** with context pre-filled (e.g., `prdId` or `workItemId`).
     * Otherwise shows how other teams automate that exact step with **Install template to Draft** (for `playbooks:author`) or **Share link with Project Admin**.

---

## 4. Database Schema Additions

All new tables use Drizzle ORM (`src/server/db/drizzle.ts`), `node-pg-migrate` SQL migrations, `timestamp(..., { withTimezone: true, mode: 'string' })`, and narrow normalized child tables well below the 50-column limit (`postgresql-db.mdc`):

1. **`project_playbook_limits`** (`project` PK, `max_active_execution_runs` int default `20`, `max_human_waiting_runs` int default `100`, `max_queued_runs` int default `50`, `updated_by` text, `updated_at` timestamptz) — stores per-project concurrency overrides (`WS-2`).
2. **`playbook_runs` column additions** (`queued_at` timestamptz nullable) + extend `status` check constraint to include `'queued'` (`WS-2`).
3. **`playbook_version_overviews`** (`version_id` uuid PK FK → `playbook_definition_versions.id` ON DELETE CASCADE, `status` text `'generating' | 'ready' | 'failed'`, `overview` jsonb `$type<PlaybookGeneratedOverview>()`, `model_id` text, `generated_at` timestamptz) + **`playbook_draft_overviews`** (`definition_id` uuid PK, `graph_sha256` text, `overview` jsonb, `generated_at` timestamptz) (`WS-5`).
4. **`playbook_teams_threads`** (`teams_activity_id` text PK, `conversation_id` text, `user_oid` text, `run_id` uuid FK, `step_run_id` uuid FK, `chat_thread_id` text, `created_at` timestamptz) + `action_payload` jsonb nullable on `notifications` (`WS-7`).
5. **`playbook_notification_rules`** (`id` uuid PK, `definition_id` uuid FK ON DELETE CASCADE, `event_kind` text, `recipient_kind` text, `recipient_target` text nullable, `channels` jsonb `$type<Array<'in_app' | 'teams'>>()`, `enabled` boolean, `created_at` timestamptz) (`WS-7`).
6. **`user_playbook_subscriptions`** (`user_id` text, `definition_id` uuid FK ON DELETE CASCADE, `mode` text `'watching' | 'muted'`, `updated_at` timestamptz, composite PK `(user_id, definition_id)`) + extend user notification preferences for `playbook_action_required` and `playbook_run_updates` (`WS-7`).
7. **Shared template metadata extension** on shared template catalog rows: `module_tags` jsonb `$type<string[]>()`, `share_metrics_opt_in` boolean default `true` (`WS-8`).

---

## 5. API & Route Surface

All project-scoped endpoints mount on `src/server/routes/playbooks.ts` with `requireAuth`, `requireProjectAccess`, and the corresponding `playbooks:*` RBAC middleware:

* **WS-1 (Telemetry & Console):**
  * `GET /api/playbooks/definitions/:definitionId/step-telemetry?project=...&days=14` (`playbooks:view`) — aggregated active counts, pass/fail rates, and median durations per node ID.
* **WS-2 (Concurrency Admin & Queue):**
  * `GET /api/playbooks/limits?project=...` (`playbooks:view`) — current active execution count, human-waiting count, queued count, and effective project caps.
  * `PUT /api/playbooks/limits` (`playbooks:admin` or `isSuperAdmin`) — update `project_playbook_limits`.
* **WS-3 (ADO Identity Health):**
  * `GET /api/admin/ado-identity-health` (`admin:roles` / `isSuperAdmin`) — verifies active `ADO_AUTH_MODE`, resolved ADO display name, and token expiry status.
* **WS-4 (Capabilities & MCPs):**
  * `GET /api/playbooks/capabilities?project=...` (`playbooks:author`) — lists built-in read/write integrations and usable project MCP servers (`McpServersView`) for `PlaybookStepInspector`.
* **WS-5 (AI Overview & Subgraph Planner):**
  * `GET /api/playbooks/definitions/:definitionId/versions/:versionId/overview?project=...` (`playbooks:view`) — returns stored `PlaybookGeneratedOverview`.
  * `POST /api/playbooks/definitions/:definitionId/draft-overview?project=...` (`playbooks:author`) — generates/returns hash-cached draft overview.
  * `POST /api/playbooks/plan-subgraph` (`playbooks:author`) — replaces regex `/recommend` for Wave 2; accepts `{ project, definitionId, goal, graph, selectedNodeId }` and returns validated `{ nodes, edges, layoutPositions, issues, explanation }`.
* **WS-7 (Notifications & Inline Gate Actions):**
  * `GET / PUT /api/playbooks/definitions/:definitionId/notification-rules?project=...` (`playbooks:author`).
  * `PUT /api/playbooks/definitions/:definitionId/subscription?project=...` (`playbooks:view`) — user watch/mute toggle.
  * `POST /api/notifications/:id/playbook-gate-decide` (authenticated recipient, delegates to `playbookGateService` with `requireProjectAccess`).
* **WS-8 (Cross-Team Showcase):**
  * `GET /api/playbooks/showcase?moduleTag=...` (`Authenticated User`) — returns shared templates with stored AI overviews and opted-in 30-day aggregate run stats.

---

## 6. Architecture Diagrams

### 6.1 Burst Queue, Split Suspension Pools & Actionable Teams Gate Flow

```mermaid
sequenceDiagram
    actor Trigger as Webhook / User
    participant API as Playbooks Route & Guard
    participant DB as PostgreSQL (Apex Tables)
    participant Worker as V2 Worker (Service Bus)
    participant Teams as Teams Bot (CloudAdapter)
    actor Approver as Approver in Teams

    Trigger->>API: startRun(project, definitionId, input)
    API->>DB: Check running (<5) & active_execution (<20)
    alt Transition or Active Execution Cap Full
        API->>DB: INSERT playbook_runs (status = 'queued')
        API-->>Trigger: 202 Accepted (runId, status: 'queued')
        Note over DB,API: Drain promotes FIFO when slot frees
    else Capacity Available
        API->>DB: INSERT playbook_runs (status = 'running')
        API->>Worker: Enqueue read-only Agent + resolved MCP spec
        API->>DB: suspendStepRun(reason = 'agent_run') [Pool: 20]
    end

    Worker-->>API: Terminal event (report ready)
    API->>DB: Advance to approval-gate -> suspendStepRun(reason = 'approval_gate') [Pool: 100]
    API->>Teams: Send signed Adaptive Card (Approve / Reject + Note)
    Approver->>Teams: Clicks Approve with comment
    Teams->>API: Invoke adaptiveCard/action (aadObjectId + HMAC)
    API->>DB: Verify RBAC & approverPool -> resumeStepRun('approved')
    API->>Teams: updateActivity (Card locked: "Approved by @Approver")
    API->>DB: Execute gated leaves-apex step with Apex ADO Service Identity
```

### 6.2 Four-Wave Delivery Dependency Map

```mermaid
flowchart TD
    subgraph Wave1["Wave 1: Ops, Scale & Identity"]
        W1A["#1 Dedicated Run Console"]
        W1B["#12 Split Pools + Burst Queue"]
        W1C["#8 Apex ADO Service Identity"]
    end

    subgraph Wave2["Wave 2: Capabilities & Intelligence"]
        W2A["#6 Built-in Agent Connectors (retire node)"]
        W2B["#7 Project & Internal MCPs on Agents"]
        W2C["#9 Publish-Time Stored AI Overview"]
        W2D["#10 Prompt-to-Subgraph AI Planner"]
    end

    subgraph Wave3["Wave 3: Loops, Live Canvas & Notifications"]
        W3A["#11 Dashboard Interactive Live Canvas"]
        W3B["#3 SESE Subgraph Loops (foreach / until)"]
        W3C["#4 Actionable Teams Cards & Reply Routing"]
        W3D["#5 Two-Layer Notification Config"]
    end

    subgraph Wave4["Wave 4: Marketability & Adoption"]
        W4A["#2 Cross-Team Showcase + Home Spotlight + Module Pills"]
    end

    W1A --> W3A
    W1A --> W3B
    W1B --> W2B
    W2A --> W2D
    W2B --> W2D
    W2C --> W4A
    W2D --> W3B
    W3C --> W4A
    W3D --> W4A
```

---

## 7. Key Invariants & Verification Strategy

1. **Backward Compatibility of Published Graphs:** Unit and integration tests assert that existing published versions containing `connector` nodes (`addable: false`) and legacy linear `foreach`/`until` chains execute identically before and after Waves 2–3.
2. **External Write Gate Invariant (`TBI-034`):** Conformance tests in `playbookGuard.test.ts` assert that `cursor-agent` with `allowExternalWrites: false` (read connectors + read MCPs) publishes without a gate, while `allowExternalWrites: true` is rejected at publish and runtime unless every inbound path crosses an `approval-gate`.
3. **V2 Worker No-Policy Boundary:** `noDatabaseImports.test.ts` continues passing; parity tests verify that MCP schemas, read/write tool allowlists, and proxy tokens arrive fully resolved on the V2 execution specification with zero `??` defaults inside worker code.
4. **Database Pool & Concurrency Isolation:** Integration tests prove that `100` runs parked at `approval-gate` block `0` incoming `cursor-agent` runs, and a simultaneous burst of `25` webhook triggers records `5` active + `20` `'queued'` runs with `0` dropped starts while `ENGINE_POOL_MAX` remains `5`.
5. **Authenticated Bot Actions:** `teamsBotService` unit tests verify forged signatures, mismatched Entra `aadObjectId`, cross-project users, and duplicate clicks on already-decided gates are rejected cleanly without mutating run state.
6. **Deterministic Stored Overviews:** Tests verify `playbook_version_overviews` writes once per `version_id` on publish and subsequent `GET` requests perform zero model calls.
