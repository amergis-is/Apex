/**
 * Apex-vocabulary contracts for playbook orchestration.
 *
 * Everything the rest of Apex sends to, or receives from, the engine is described here. No type in
 * this file may be derived from an engine package: the wrapper exists so that swapping the engine
 * is a change inside `src/server/services/playbookEngine/` and nowhere else, and that only holds
 * while its signatures speak Apex's own language.
 *
 * The row shapes below mirror the four Apex-owned tables. They are the whole of what Apex needs to
 * answer "what happened, and what happens next" — the engine's own store is a disposable execution
 * cache, so nothing here may depend on it being present.
 */
import type { ZodType } from 'zod';
import type { ApprovalMode, ReviewerDocumentType } from './approvals';
import type { EffortLevel } from './effort';
import type { PlaybookAgentRunPolicy } from './playbookExecutionCapability';
import type { PlaybookRunContextMode, PlaybookRunContextSection } from './playbookRunContext';

// ── Per-project spend admission ──────────────────────────────────────────────

export interface PlaybookSpendPolicy {
  project: string;
  enabled: boolean;
  baselineCostUsd: string;
  capUsd: string;
  warningActive: boolean;
  warningGeneration: number;
  warningCrossedAt: string | null;
  warningRecipientUserIds: string[];
  overrideByUserId: string | null;
  overrideToUsd: string | null;
  overrideAt: string | null;
  overrideReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookSpendPolicyView extends PlaybookSpendPolicy {
  currentSpendUsd: string;
  warningThresholdUsd: string;
  startsBlocked: boolean;
}

export interface UpdatePlaybookSpendPolicyRequest {
  project: string;
  enabled?: boolean;
  capUsd?: string;
  reason: string;
}

export interface PlaybookSpendCapExceededResponse {
  error: string;
  code: 'PLAYBOOK_SPEND_CAP_EXCEEDED';
  currentSpendUsd: string;
  capUsd: string;
  requiredPermission: 'playbooks:admin';
}

export interface AiCostUndercountReport {
  environment: string;
  periodFrom: string;
  periodTo: string;
  totalUsageEvents: number;
  estimatedZeroCostEvents: number;
  estimatedZeroCostShare: number;
  unknownProjectEvents: number;
  unknownProjectCostUsd: number;
  cursorTeamApiKeyPresent: boolean;
  defaultNoHistoryCapUsd: string | null;
  generatedAt: string;
}

// ── Status vocabularies ───────────────────────────────────────────────────────

/**
 * Lifecycle of a definition version. Only this column may move after publication; the graph itself
 * is frozen, which is what lets a run pin a version and trust it for days.
 */
export const PLAYBOOK_VERSION_STATUSES = ['draft', 'published', 'deprecated', 'archived'] as const;
export type PlaybookVersionStatus = (typeof PLAYBOOK_VERSION_STATUSES)[number];

/**
 * States a run can be observed in.
 *
 * `expired` is a peer of the other terminals rather than a flag on `failed` because the whole point
 * is distinguishing "nobody came" from "something broke" — an approval gate that timed out is not a
 * malfunction, and a status view that conflates them tells an operator the wrong story.
 */
export const PLAYBOOK_RUN_STATUSES = [
  /** Accepted by admission but not started yet. Promoted FIFO when capacity opens. */
  'queued',
  'running',
  'suspended',
  'completed',
  'cancelled',
  'failed',
  'expired',
] as const;
export type PlaybookRunStatus = (typeof PLAYBOOK_RUN_STATUSES)[number];

/**
 * States an individual step can be observed in.
 *
 * `failed_retryable` exists only here, not on the run: it is what a live agent step becomes when the
 * process dies mid-turn, and the ADR's exit criterion asks for manual retry of that step rather than
 * failure of the whole run. Cursor work cannot resume mid-turn, so the step is parked for a person
 * instead of being retried automatically.
 */
export const PLAYBOOK_STEP_RUN_STATUSES = [
  'pending',
  'running',
  'suspended',
  'completed',
  'failed',
  'failed_retryable',
  'cancelled',
  'expired',
] as const;
export type PlaybookStepRunStatus = (typeof PLAYBOOK_STEP_RUN_STATUSES)[number];

/**
 * Step states that are still waiting on something. The `expires_at` index is partial over exactly
 * this set, so the reconciliation sweep scans open suspensions rather than all run history.
 */
export const PLAYBOOK_STEP_RUN_OPEN_STATUSES = ['pending', 'running', 'suspended'] as const;

/** Why a run is parked. Every kind resumes through the same path, per BR-008. */
export type PlaybookSuspendReason = 'approval_gate' | 'agent_run' | 'interview' | 'build' | 'interactive_agent';

// ── Definition graph ──────────────────────────────────────────────────────────

/**
 * A node's step type is a plain string here on purpose. The registry that decides which step types
 * exist, and what each one requires, is FEAT-004's contract — naming the three Phase 0 types in this
 * union would put the vocabulary in two places and make adding a fourth a shared-types change.
 */
/** Flow steps and connectors say what they are on the canvas, so they do not need a title. */
export const PLAYBOOK_UNTITLED_STEP_TYPES: readonly string[] = ['branch', 'join', 'foreach', 'until', 'loop-end', 'connector'];

export function playbookStepNeedsTitle(stepType: string): boolean {
  return !PLAYBOOK_UNTITLED_STEP_TYPES.includes(stepType);
}

export interface PlaybookGraphNode {
  id: string;
  stepType: string;
  /** What the author calls this step. Required to publish every step except flow steps. */
  title?: string;
  /**
   * Immutable contract version stamped when a draft is published.
   *
   * Drafts and Playbook versions published before contract versioning may omit this value; those
   * rows use version 1. Projects version the graph, not the shared step type itself.
   */
  stepTypeVersion?: number;
  /** Frozen execution policy for an agent node on an immutable published version. */
  agentPolicy?: PlaybookAgentRunPolicy;
  config?: Record<string, unknown>;
  /**
   * When true, every outbound edge starts. A branch still chooses one arm.
   * Only a `join` step may receive those arms.
   */
  parallel?: boolean;
}

export interface PlaybookGraphEdge {
  from: string;
  to: string;
  /** Branch conditions arrive in Phase 1, evaluated against a named prior step's output schema. */
  condition?: string;
}

/** The frozen content of a published version. Stored as `jsonb` on the version row. */
export interface PlaybookGraph {
  nodes: PlaybookGraphNode[];
  edges: PlaybookGraphEdge[];
}

/** Node id → canvas coordinates for one definition version. Not part of `PlaybookGraph`. */
export type PlaybookLayoutPositions = Record<string, { x: number; y: number }>;

export interface PlaybookVersionLayout {
  versionId: string;
  positions: PlaybookLayoutPositions;
  updatedAt: string;
}

/** Registry metadata for the authoring canvas step palette. */
export interface PlaybookStepTypePaletteItem {
  stepType: string;
  schemaVersion: number;
  label: string;
  sideEffect: PlaybookStepSideEffect;
  requiredPermissions: readonly string[];
  inputJsonSchema: Record<string, unknown>;
  outputJsonSchema: Record<string, unknown>;
  /** Output fields that exist only when the step config has a `connectorOperation`. */
  operationOutputFields?: readonly string[];
  canSuspend: boolean;
  /** False for step types only Apex places (interview, build); existing graphs still render them. */
  addable: boolean;
  /** Set when this project cannot use the step yet. The library shows it and refuses to add it. */
  unavailableReason?: string;
}

/** A Skill an Agent task step can run, from `GET /api/playbooks/skills`. */
export interface PlaybookSkillOption {
  /** Repository-relative path stored in the step's `skillPath`. */
  path: string;
  name: string;
  description: string;
  /** Null when the frontmatter does not declare `playbook-capabilities`. */
  capabilities: string[] | null;
  /** False only when the capability list names something Apex does not recognize. */
  runnable: boolean;
  /** Base skills are shared files. Project skills belong to one project. */
  group?: 'base' | 'project';
  /**
   * What the skill's own frontmatter declares. An interactive skill makes an Agent task chat with
   * its assignee; anything else (including no declaration) runs on its own.
   */
  skillType?: 'autonomous' | 'interactive' | null;
  unavailableReason?: string;
}

export type PlaybookDryRunIssueKind = 'graph' | 'stub' | 'branch' | 'capability' | 'unconnected';

/** A project setting or feature flag that a step needs before it can run. */
export interface PlaybookSetupGap {
  stepId: string;
  stepTitle: string;
  message: string;
}

export interface PlaybookDryRunIssue {
  /** The step or connector the problem is on. Empty when it belongs to the whole graph. */
  nodeId: string;
  /** Set when the problem is on one connection between two steps. */
  edge?: { from: string; to: string };
  kind: PlaybookDryRunIssueKind;
  message: string;
}

export interface PlaybookDryRunResult {
  verdict: 'passed' | 'failed';
  limit: string;
  manifest: string[];
  authorFootnote: { held: string[]; missing: string[] };
  issues: PlaybookDryRunIssue[];
  capabilityManifest: Array<{
    nodeId: string;
    skillPath: string;
    executionProfile: string;
    capabilities: string[];
    skillSha256: string;
  }>;
}

export const PLAYBOOK_DRY_RUN_LIMIT =
  'This check covers structure, classification, authority, and branch reachability. ' +
  'It cannot tell you whether an agent step will produce usable output, whether an ingested ' +
  'artifact will parse, or whether an approver pool will still have members when a run reaches it.';

// ── Row shapes (mirror the four Apex-owned tables) ────────────────────────────

/** A definition has identity that outlives any single version, which is why it is its own row. */
export interface PlaybookDefinition {
  id: string;
  project: string;
  name: string;
  description: string | null;
  /**
   * Shipped template that installed this definition. Null for definitions
   * created in the project rather than copied from a template.
   */
  templateKey: string | null;
  /** Monotonic shipped template version recorded at install. Null when templateKey is null. */
  templateVersion: number | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookDefinitionVersion {
  id: string;
  definitionId: string;
  versionNumber: number;
  graph: PlaybookGraph;
  status: PlaybookVersionStatus;
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
  /** Draft revision time; refreshed on draft save and when publish advances the retained draft. */
  updatedAt: string;
}

export interface PlaybookRun {
  id: string;
  project: string;
  /** A run never follows a version it did not start on. */
  definitionVersionId: string;
  /** The authorization identity for the whole run, per BR-003. */
  initiatorUserId: string;
  status: PlaybookRunStatus;
  /**
   * Documented reason when the caller explicitly pinned an older published version. Null when the
   * run resolved to the project's current published version.
   */
  versionPinReason: string | null;
  /**
   * Incremented by the runtime as steps execute, never computed on read. The structural guards in
   * FEAT-005 are synchronous, and making a synchronous guard depend on an aggregate scan is how
   * admission checks become slow enough to skip.
   */
  stepCount: number;
  agentStepCount: number;
  startedAt: string;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PlaybookStepRun {
  id: string;
  runId: string;
  /** The node id within the pinned version's graph. */
  stepId: string;
  stepType: string;
  /** The node's title in the pinned version, when the author gave it one. */
  title?: string;
  status: PlaybookStepRunStatus;
  /** Null for `approval-gate` and `notify` steps, which correlate to no agent run. */
  agentRunId: string | null;
  resumeToken: string | null;
  /** Fully resolved input used by execution and later gate review. */
  inputInline?: Record<string, unknown> | null;
  gatePoolKey?: ReviewerDocumentType | null;
  gateApprovalMode?: ApprovalMode | null;
  /** Full output for small results, or a safe summary when outputBlobRef is present. */
  outputInline: Record<string, unknown> | null;
  outputBlobRef: PlaybookStepBlobRef | null;
  /** Every suspension has one; reconciliation ends the run as expired once it passes. */
  expiresAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Display names of the people named in this step's output, by user id. */
  people?: Record<string, string>;
}

export type PlaybookStepActivityKind = 'prompt' | 'tool' | 'thinking' | 'message' | 'status' | 'error';

/** One line in a step's live log, oldest first. */
export interface PlaybookStepActivityEntry {
  id: string;
  kind: PlaybookStepActivityKind;
  title: string;
  detail?: string;
  at: string;
}

/** What `GET /runs/:runId/steps/:stepRunId/activity` returns for a running or finished step. */
export interface PlaybookStepActivity {
  stepRunId: string;
  status: PlaybookStepRunStatus;
  /** The chat thread backing this agent step, used by the live Chat Harness viewer/composer. */
  threadId?: string | null;
  agentRun: {
    status: string;
    phase: string | null;
    label: string | null;
    queuedAt: string | null;
    startedAt: string | null;
    progressAt: string | null;
    lastError: string | null;
  } | null;
  entries: PlaybookStepActivityEntry[];
  /** The chat between the assignee and the agent. Set only for an interactive Agent task. */
  conversation?: PlaybookStepChatMessage[];
  /** What the composer may offer. Set only for an interactive Agent task. */
  chat?: PlaybookStepChatSettings;
}

/** Composer settings for an interactive Agent task, resolved by the server for the current viewer. */
export interface PlaybookStepChatSettings {
  /** The model the next turn uses when the viewer does not pick one. */
  model: string;
  /** True when the Playbook author set the step's model, so the viewer cannot change it. */
  modelLocked: boolean;
  /** False when the step's turns run on a path that cannot carry files to the agent. */
  attachmentsSupported: boolean;
  /** True when the viewer is the step's assignee. Everyone else reads the chat. */
  viewerCanSend: boolean;
  /** Display name of the assignee, or null when it cannot be resolved. */
  assigneeName: string | null;
}

/** One message in an interactive Agent task's chat, oldest first. */
export interface PlaybookStepChatMessage {
  id: string;
  role: 'user' | 'agent';
  text: string;
  at: string;
}

export interface PlaybookStepBlobRef {
  schemaVersion: 1;
  container: string;
  key: string;
  sha256: string;
  sizeBytes: number;
  contentType: 'application/json';
}

export interface PlaybookStepOutputEnvelope {
  schemaVersion: 1;
  project: string;
  runId: string;
  stepRunId: string;
  stepId: string;
  stepType: string;
  completedAt: string;
  output: Record<string, unknown>;
}

// ── Reconstruction projection ─────────────────────────────────────────────────

export interface PlaybookRunSummary {
  runId: string;
  project: string;
  definitionId: string;
  definitionName: string;
  definitionVersionId: string;
  versionNumber: number;
  status: PlaybookRunStatus;
  initiatorUserId: string;
  /** Resolved from app_users on list responses; null when the row is missing. */
  initiatorName?: string | null;
  /** The administrator the run acts as after a takeover. Absent while it acts as its initiator. */
  actingUserId?: string;
  startedAt: string;
  completedAt: string | null;
  /** Why the run failed. Null for other statuses and for older failed runs. */
  failureReason?: string | null;
}

/**
 * Carries an accurate total alongside a capped page, because a status view that says "20 runs" when
 * there are 300 is worse than one that shows 20 and says so.
 */
export interface PlaybookRunListResult {
  runs: PlaybookRunSummary[];
  total: number;
}

/** What a suspended run is waiting on, and until when. Absent unless a step is actually parked. */
export interface PlaybookSuspensionDetail {
  stepId: string;
  reason: PlaybookSuspendReason;
  deadline: string | null;
  /** Resource that completes the wait. Phase 1 uses this for the linked interview id. */
  actionId?: string | null;
}

/**
 * The answer to "what happened, and what happens next" — assembled from Apex tables alone. Exit
 * criterion E4 drops every engine table and asserts this is still correct.
 */
export interface PlaybookRunDetail extends PlaybookRunSummary {
  /** Display name of the person who started the run, or null when it cannot be resolved. */
  initiatorName?: string | null;
  actingUserName?: string | null;
  steps: PlaybookStepRun[];
  /** The step the run is currently on: the parked one, or the first that has not finished. */
  currentStepId: string | null;
  suspension: PlaybookSuspensionDetail | null;
}

/** A step's status note, read again after the step recorded it. */
export interface PlaybookRunStatusNote {
  stepRunId: string;
  text: string;
  attention: boolean;
  /** True while a later read can give a different answer. */
  pending: boolean;
}

// ── Step types ────────────────────────────────────────────────────────────────

/**
 * What a step type declares about itself.
 *
 * This file carries the *shape*; the registry in `src/server/services/playbookSteps/` carries the
 * values. That split is deliberate — TBI-016 requires the registry to be the only place a step type
 * is declared, so naming `cursor-agent` here would create a second declaration site and make adding
 * a fourth type a shared-types change.
 *
 * The union below encodes BR-005 in the type system: a descriptor that can suspend cannot be
 * written without a deadline, because a suspension with no deadline is a run that waits forever and
 * no sweep can ever end. The registry checks the same rule at runtime anyway — the type only
 * protects descriptors written as literals, and a descriptor assembled dynamically or widened
 * through a cast would slip past it.
 */
interface PlaybookStepTypeDescriptorBase {
  stepType: string;
  /** Version of the input/output contract. Increment only for a breaking contract change. */
  schemaVersion: number;
  /**
   * Skill paths this step type may run, when the type keeps a list.
   *
   * Absent means the step type does not restrict the path. An empty list refuses every Skill.
   */
  allowedSkillPaths?: readonly string[];

  /**
   * Whether this type counts against the per-definition agent-step cap.
   *
   * Explicit rather than derived from whether the step names a Skill. A type can run a Skill
   * without being an agent turn, or be one without naming a Skill, and a guard that silently
   * stopped counting would be discovered by an unexpected bill rather than by a test.
   */
  isAgentStep: boolean;
  /** True when the agent gets and reports the notes of the run. Other steps never receive them. */
  takesRunContext?: boolean;

  /**
   * What executing this step does outside its own row, in the PRD's vocabulary.
   *
   * Read by two rules. TBI-024 re-checks the initiator's permissions before any step that is not
   * `read`, and TBI-034 refuses to publish a graph where a `leaves-apex` node is reached from
   * anything but an `approval-gate`. Both read the classification in force now rather than the one
   * a version was published under, which is why it lives on the descriptor and not in the graph.
   */
  sideEffect: PlaybookStepSideEffect;

  /**
   * What the run initiator must hold for a step of this type to execute, per TBI-033.
   *
   * Non-empty by construction: a step type that names no permission would execute on whatever
   * authority admitted the run, which is how `playbooks:run` quietly becomes an umbrella for
   * effects nobody granted it for. A later step type declares its own domain permissions here
   * rather than inheriting these by convention. The registry re-checks emptiness at runtime too,
   * because a tuple is only non-empty while nobody has cast their way past it.
   */
  requiredPermissions: readonly [string, ...string[]];

  /**
   * What a graph node's `config` must contain for this step type, and what the step yields.
   *
   * Typed as Zod rather than as a TypeScript interface because both are read at runtime by things
   * that hold no compile-time type for the step: a node's stored `config`, an adapter's result on
   * its way to being recorded as complete, and — later — a gate rendering the input to an approver
   * and a branch condition evaluated against the output.
   *
   * Retrievable by step-type key from the registry, so inspecting what a step type takes and
   * returns never involves instantiating an adapter or starting anything.
   */
  inputSchema: ZodType<Record<string, unknown>>;
  outputSchema: ZodType<Record<string, unknown>>;
  /** Fields of `outputSchema` that a step produces only when its config has a `connectorOperation`. */
  operationOutputFields?: readonly string[];
}

/**
 * `read` is a step whose only trace is its own step-run row — a gate waiting on a person records a
 * decision and nothing else. `writes-apex` changes Apex state a user can see. `leaves-apex` reaches
 * a system Apex does not own, which cannot be rolled back by anything here and is therefore the
 * only classification that mandates an approval gate in front of it.
 */
export const PLAYBOOK_STEP_SIDE_EFFECTS = ['read', 'writes-apex', 'leaves-apex'] as const;
export type PlaybookStepSideEffect = (typeof PLAYBOOK_STEP_SIDE_EFFECTS)[number];

export type PlaybookStepTypeDescriptor =
  | (PlaybookStepTypeDescriptorBase & {
      canSuspend: true;
      /** Required. How long the step waits before the sweep ends the run as expired. */
      defaultDeadlineMs: number;
      /** Whether a definition may shorten or extend the default for a particular step. */
      deadlineOverridable: boolean;
      /**
       * What ends the wait — a person or a machine. Both resume through the same primitive
       * (BR-008), so this is not a branch in the execution path; it is what the status view reads
       * to tell an operator whether to go find someone or go look at a queue.
       */
      suspendReason: PlaybookSuspendReason;
    })
  | (PlaybookStepTypeDescriptorBase & {
      canSuspend: false;
      defaultDeadlineMs?: never;
      deadlineOverridable?: never;
      suspendReason?: never;
    });

// ── Per-step-type configuration ───────────────────────────────────────────────
//
// What a graph node's `config` carries for each production step type, for callers that hold the
// config at compile time. The authority is the descriptor's `inputSchema` in the registry, which is
// what actually validates a stored node config; these interfaces mirror it and nothing more.

export interface PlaybookAgentConnectorOperation {
  integration: string;
  operation: string;
  parameters?: Record<string, string>;
  /** The repository tools read the commit that the response names in `headSha`. */
  readHeadCommit?: boolean;
}

export interface CursorAgentStepConfig {
  /** Repo-relative Skill path. Loaded before the agent run is enqueued. Blank runs the built-in default. */
  skillPath?: string;
  /** Results the agent must choose from. The choice becomes the step's `outcome` for branches. */
  outcomes?: string[];
  /** The results from `outcomes` that the run header marks as needing attention. */
  attentionOutcomes?: string[];
  /**
   * Commit or branch the repository tools read, usually bound from an earlier step. Blank reads the
   * project branch. Autonomous steps only.
   */
  repositoryRef?: string;
  /**
   * One integration operation that Apex runs before the agent starts. The agent gets the response,
   * and the typed fields of the step output come from the response, not from the agent's text.
   * Autonomous steps only.
   */
  connectorOperation?: PlaybookAgentConnectorOperation;
  prompt: string;
  model?: string;
  /** Server-owned capability profile; only profiles resolved as read-only may be published. */
  mcpProfile?: string;
  /**
   * When true, the step counts as one that leaves Apex. Every path into it must cross an approval
   * gate, at publish and at run time. Defaults to false. The step still runs read-only tools.
   */
  allowExternalWrites?: boolean;
  /**
   * A definition may shorten the 60-minute ceiling of an autonomous task. An interactive step
   * waits for a person, so it takes 1 hour to 14 days (7 days by default).
   */
  deadlineMs?: number;
  /** Existing validation thread to enqueue onto instead of creating one. */
  threadId?: string;
  /** Immediate approval-gate node id. The initiator chats; only the gate asks for approval. */
  handoffToGate?: string;
  /** Optional typed proposal for an interactive step. */
  proposalKind?: 'github-issues@1' | 'delivery-documents@1';
  /** The run initiator chats, requests revisions, and approves the result in this step. */
  reviewByInitiator?: boolean;
  /** Whether the agent gets the notes of earlier steps. Missing keeps the behavior from before the option. */
  runContext?: PlaybookRunContextMode;
  /** The notes a Fresh step still gets. */
  runContextInputs?: PlaybookRunContextSection[];
  /** Required when an interactive step is not assigned to the run initiator. */
  assigneeUserId?: string;
  assigneeEmail?: string;
}

interface CloudAgentStepOptions {
  /** Overrides the project's default Cloud Agent model for this node. */
  model?: string;
  deadlineMs?: number;
}

export type CloudAgentStepConfig = CloudAgentStepOptions & ({
  /** Existing graphs infer an Azure DevOps work item when no source is set. */
  source?: undefined;
  workItemId?: number | string;
  workItemSource?: 'automatic' | 'manual';
  workItemType?: string;
  state?: string;
  tags?: string;
  prompt?: string;
} | {
  /** Always uses the project's default GitHub repository and cloud agent merge branch. */
  source: 'github-issue';
  issueNumber: number | string;
  /** The issue read when the run started, if available. */
  issueUrl?: string;
  /** The approved specification and implementation plan, usually bound from earlier steps. */
  prompt: string;
  /** Reviewed Markdown files, bound from the spec and planning steps as JSON packages. */
  specification?: string;
  implementationPlan?: string;
});

export interface ApprovalGateStepConfig {
  /** Overrides the descriptor's 48-hour default for this step only. */
  deadlineMs?: number;
  /** Shown to whoever is deciding. */
  subject?: string;
  /** Existing reviewer-pool identity resolved against current membership at suspension. */
  approverPool?: ReviewerDocumentType;
  /** Graph step whose resolved input snapshot the approver reviews. */
  gatedStepId?: string;
  /** Send each approver an Apex notification (and Teams bot message) when the gate opens. */
  notifyApprovers?: boolean;
  /** Take the approval the run initiator gave in the chat step directly before this gate. */
  acceptInitiatorReview?: true;
}

export type NotifyRecipientKind = 'initiator' | 'owner' | 'user' | 'group';

export type NotifyChannel = 'in_app' | 'teams';

export interface NotifyStepConfig {
  title: string;
  body?: string;
  link?: string;
  /** Defaults to the run initiator, who is the only identity Phase 0 can resolve (BR-003). */
  recipientUserId?: string;
  /** Defaults to `user` when recipientUserId is set, otherwise `initiator`. */
  recipientKind?: NotifyRecipientKind;
  /** Required when recipientKind is `group`. Matched by name within the run's project. */
  groupName?: string;
  /** Defaults to both channels. `teams` sends a direct message through the bot. */
  channels?: NotifyChannel[];
}

/**
 * What happened to a Teams direct message. `not_installed` means the recipient has not installed the
 * bot, so only the in-app notice reached them. The step still completes.
 */
export const NOTIFY_TEAMS_RESULTS = ['sent', 'not_installed', 'type_disabled', 'failed'] as const;
export type NotifyTeamsResult = (typeof NOTIFY_TEAMS_RESULTS)[number];

export interface NotifyStepDelivery {
  recipientUserId: string;
  notificationId: string;
  /** True when the step asked for a Teams direct message. */
  teamsRequested: boolean;
  /** Set only when Teams was requested. Missing when the in-app row was reused from an earlier send. */
  teamsResult?: NotifyTeamsResult;
}

export const PLAYBOOK_NOTIFICATION_EVENT_KINDS = [
  'gate_waiting',
  'run_failed',
  'run_expired',
  'run_completed',
] as const;
export type PlaybookNotificationEventKind = (typeof PLAYBOOK_NOTIFICATION_EVENT_KINDS)[number];

export const PLAYBOOK_NOTIFICATION_RECIPIENT_KINDS = [
  'initiator',
  'owner',
  'specific_user',
  'project_group',
] as const;
export type PlaybookNotificationRecipientKind =
  (typeof PLAYBOOK_NOTIFICATION_RECIPIENT_KINDS)[number];

/**
 * One lifecycle rule for a Playbook. `recipientTarget` is a user id for `specific_user`, a group
 * name for `project_group`, and null otherwise.
 */
export interface PlaybookNotificationRule {
  id: string;
  eventKind: PlaybookNotificationEventKind;
  recipientKind: PlaybookNotificationRecipientKind;
  recipientTarget: string | null;
  channels: NotifyChannel[];
  enabled: boolean;
}

/** The body a client sends when it saves a Playbook's rules. Ids are assigned by the server. */
export type PlaybookNotificationRuleInput = Omit<PlaybookNotificationRule, 'id'>;

/**
 * A user's own setting for one Playbook (Part 4 item #5, layer 2). No row means `watching`.
 * `muted` hides Run Updates for that Playbook. Action Required notices always reach the user.
 */
export const PLAYBOOK_SUBSCRIPTION_MODES = ['watching', 'muted'] as const;
export type PlaybookSubscriptionMode = (typeof PLAYBOOK_SUBSCRIPTION_MODES)[number];

export type InterviewStepMode = 'human_led' | 'multi_agent_assisted';

export interface InterviewStepConfig {
  /** human_led opens the current interview workspace. multi_agent_assisted uses the Lead and Requirements agents. */
  mode: InterviewStepMode;
  /**
   * Stable slug of an interview profile in the target project.
   * A template stores a slug, never a settings row id or a Skill path.
   * May be a `${input.interviewProfileKey}` binding.
   */
  profileKey: string;
  deadlineMs?: number;
  /** First message to the intake agent. Absent means the historical "Begin." */
  openingMessage?: string;
  /** Project skill settings row. Absent means the project's default repository. */
  skillSettingsId?: string;
}

export interface BuildStepConfig {
  buildRunId: string;
  briefId: string;
  interviewId: string;
}

export interface BuildStepOutput {
  buildRunId: string;
  status: 'accepted' | 'cancelled' | 'failed';
  pullRequestUrl?: string;
}

/** Profile fields copied onto the interview when the step starts. Later settings edits do not change it. */
export interface InterviewProfileSnapshot {
  mode: InterviewStepMode;
  key: string;
  skillPath: string;
  model: string | null;
  effort: EffortLevel | null;
  wantsDesignPrototype: boolean;
  wantsTestCases: boolean;
}

export interface InterviewStepOutput {
  interviewId: string;
  briefId: string;
  briefVersion: number;
  approvedBy: string;
  approvedAt: string;
  unresolvedCount: number;
}

export interface IngestArtifactStepConfig {
  documentType: 'design_doc' | 'prd';
  documentId: string;
  validationThreadId: string;
  scorecard?: Record<string, unknown> | string;
  reportMd?: string;
}

/** `exists` and `missing` ignore `value`. `contains` is a case-insensitive text match. */
export type PlaybookBranchOperator =
  | 'eq' | 'neq' | 'in' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains' | 'exists' | 'missing';

/** Lowercase words, digits, spaces, and hyphens, so the agent's answer compares exactly. */
export const PLAYBOOK_OUTCOME_PATTERN = /^[a-z0-9][a-z0-9 -]{0,39}$/;
export const PLAYBOOK_MAX_OUTCOMES = 8;
/** Longest note a person can leave on an approval for the steps after it. */
export const PLAYBOOK_GATE_NOTE_MAX = 4000;

export interface PlaybookBranchCondition {
  sourceStepId: string;
  field: string;
  operator: PlaybookBranchOperator;
  /** Unused by `exists` and `missing`. */
  value?: unknown;
}

export interface BranchStepConfig {
  condition: PlaybookBranchCondition;
  /** Named edge condition selected when the expression matches. */
  whenTrue: string;
  /** Named edge condition selected when the expression does not match. */
  whenFalse: string;
}

export interface PlaybookSchemaDisplayField {
  path: string;
  label: string;
  value: string;
}

export interface PlaybookGateDetail {
  runId: string;
  stepRunId: string;
  subject: string;
  deadline: string;
  approvalMode: ApprovalMode;
  eligibleApproverCount: number;
  currentUserDecision: 'approved' | 'rejected' | null;
  fields: PlaybookSchemaDisplayField[];
  hasInputFields: boolean;
  canDecide: boolean;
}

/** Omitting filter on the API requests the project-wide list (Everyone). */
export type PlaybookRunFilter = 'assigned-to-me' | 'initiated-by-me';

export const playbookAssignedToMeHref = (runId?: string): string =>
  `/playbooks?filter=assigned-to-me${runId ? `&run=${encodeURIComponent(runId)}` : ''}`;

// ── Structural guards ─────────────────────────────────────────────────────────

/**
 * The six caps, split by when they can be known.
 *
 * Graph shape is fixed at publication, so checking it per run would re-derive an answer that cannot
 * have changed. Concurrency depends on what is happening right now, so it can only be checked at
 * admission. Every value lives here rather than in the service because the refusal messages name
 * the cap, and a client that formats one should not be quoting a different number from the server
 * that enforces it.
 *
 * None of these are read from cost data, per BR-007. That is asserted by VT-18 rather than left to
 * the reader, because a guard that quietly grew a network call is the failure this rule exists to
 * prevent.
 */
export const PLAYBOOK_GUARD_LIMITS = {
  /** Publish-time. Raised to 40 in Part 4 alongside maxAgentStepsPerRun: 20 for gated loop blocks. */
  maxStepsPerRun: 40,
  /** Publish-time. Raised to 20 in Part 4 to accommodate multi-agent SESE loop blocks. */
  maxAgentStepsPerRun: 20,
  /** Publish-time. One means no fan-out at all in Phase 0 — a linear graph. */
  maxFanOutWidth: 1,
  /**
   * Admission-time, per project. Runs in `running` status: the engine is moving them forward
   * synchronously, so this bounds database work, not AI work. Matches the engine pool budget.
   */
  maxTransitioningRunsPerProject: 5,
  /**
   * Admission-time, per project. Runs in `running` plus runs parked on an AI step (`agent_run`,
   * `build`). A run that is parked on an agent still holds a worker slot, so it counts here.
   */
  maxActiveExecutionRunsPerProject: 20,
  /**
   * Admission-time, per project. Runs parked on people (`approval_gate`, `interview`,
   * `interactive_agent`). Counted separately from AI work so that idle approvals cannot starve
   * agent runs. Refuses a new human park once reached.
   */
  maxHumanWaitingRunsPerProject: 100,
  /**
   * Admission-time, per project. Runs accepted but not yet started. Above this, a start is
   * refused with `queue-cap-exceeded`.
   */
  maxQueuedRunsPerProject: 50,
  /** A queued run older than this is expired instead of started. */
  queuedRunTtlMs: 2 * 60 * 60 * 1000,
} as const;

export type PlaybookGuardLimits = typeof PLAYBOOK_GUARD_LIMITS;

/**
 * Which guard refused, so a caller can react to the kind rather than parsing the message.
 *
 * `ungated-leaves-apex` is not a cap like the others — nothing about it is a number. It is here
 * because it refuses a graph at the same moment and through the same path as the caps do, and a
 * caller that already branches on this vocabulary should not need a second one to learn that
 * publication was refused.
 */
export type PlaybookGuardViolationKind =
  | 'max-steps'
  | 'max-agent-steps'
  | 'max-fan-out'
  | 'join'
  | 'loop'
  | 'active-run-cap'
  | 'suspended-run-ceiling'
  | 'queue-cap-exceeded'
  | 'ungated-leaves-apex';

export interface PlaybookGuardViolation {
  kind: PlaybookGuardViolationKind;
  /** Names the cap and the observed value. Surfaced to the caller verbatim. */
  message: string;
}

// ── Gate decisions ────────────────────────────────────────────────────────────

export type PlaybookGateDecision = 'approve' | 'reject';

export interface PlaybookGateDecisionRequest {
  decision: PlaybookGateDecision;
  comment?: string;
}

export interface PlaybookGateDecisionResponse {
  runId: string;
  status: PlaybookRunStatus;
  /** Absent when the decision was a duplicate and moved nothing. */
  resumedStepId?: string;
  /**
   * True when this call is what advanced the run. A duplicate returns `false` with a 200 rather
   * than an error: the caller asked for a decided gate and the gate is decided.
   */
  advanced: boolean;
}

// ── Reconciliation sweep ──────────────────────────────────────────────────────

/**
 * What one sweep pass did.
 *
 * TBI-021's definition of done requires the last-run outcome to be observable, and the reason is
 * worth stating: a sweep that silently stopped running looks exactly like a sweep with nothing to
 * do. Both report zero. Only the timestamp distinguishes them.
 */
export interface PlaybookSweepOutcome {
  startedAt: string;
  durationMs: number;
  /** Steps whose agent run had finished but whose terminal event never arrived. */
  resumed: number;
  /** Steps past `expires_at`, moved to `expired`. */
  expired: number;
  /** Steps with no path forward — suspended with neither a deadline nor a correlated agent run. */
  orphaned: number;
  /**
   * Runs that were settled but unfinished — every step completed, none started for the next one.
   * A steady non-zero count here means advances are being missed on the latency path rather than
   * merely arriving late, since anything the route or the event listener handles never reaches
   * this pass.
   */
  advanced: number;
  /** Present when the pass threw. The scheduler keeps ticking; one bad pass is not fatal. */
  error?: string;
}

// ── Engine wrapper operations ─────────────────────────────────────────────────

/**
 * Carried by every operation. The initiator is the authorization identity for the whole run
 * (BR-003), so it is the identity each operation is evaluated against — not whoever happens to be
 * driving this particular call.
 */
export interface PlaybookOperationContext {
  projectName: string;
  initiatorUserId: string;
}

/**
 * Every engine operation carries the run id and the pinned graph.
 *
 * The graph is passed rather than looked up because Apex has already read it — a run is admitted,
 * capacity-checked and pinned to a version before an engine is involved, and re-reading the version
 * row inside the engine would be a second query for an answer the caller is holding. It also keeps
 * the engine free of Apex's schema, which is what lets it be replaced without a migration.
 */
export interface PlaybookEngineInput extends PlaybookOperationContext {
  runId: string;
  /** The frozen graph of the version this run is pinned to, for its whole life. */
  graph: PlaybookGraph;
}

export interface PlaybookStartInput extends PlaybookEngineInput {
  /** The immutable published version being run. A run never follows a version it did not start on. */
  definitionVersionId: string;
  input?: Record<string, unknown>;
}

export interface PlaybookResumeInput extends PlaybookEngineInput {
  /** The graph node whose step has been resolved. */
  stepId: string;
  /**
   * Who resolved the step, when a person did. The approver permits continuation but does not lend
   * authority — the run keeps the initiator's identity, so this records who decided, not who the
   * run acts as.
   *
   * Absent when nobody decided anything: a terminal agent-run event and the reconciliation sweep
   * both resume runs with no person behind the call, and naming one would be a fiction.
   */
  resolvedByUserId?: string;
  output?: Record<string, unknown>;
}

export interface PlaybookCancelInput extends PlaybookEngineInput {
  cancelledByUserId: string;
  reason?: string;
}

/** Re-executes one retryable row without changing run identity or its pinned version. */
export interface PlaybookRetryInput extends PlaybookEngineInput {
  definitionVersionId: string;
  stepRunId: string;
  stepId: string;
  retriedByUserId: string;
}

export interface CancelPlaybookRunRequest {
  project: string;
  reason?: string;
}

export interface CancelPlaybookRunResponse {
  runId: string;
  status: 'cancelled';
  outcome: 'cancelled' | 'already-cancelled';
}

export interface RetryPlaybookStepRequest {
  project: string;
}

export interface RetryPlaybookStepResponse {
  runId: string;
  stepRunId: string;
  status: 'running';
  outcome: 'retried';
}

// ── Definition lifecycle API contracts (FEAT-007) ─────────────────────────────
//
// Thin Apex-vocabulary DTOs for draft/publish/deprecate and run-version pin resolution. No engine
// types appear here: the service layer speaks these shapes on both sides of the HTTP boundary.

/** Definition list row without graph payloads. */
export interface PlaybookDefinitionSummary {
  id: string;
  project: string;
  name: string;
  description: string | null;
  draftUpdatedAt: string;
  currentPublishedVersionNumber: number | null;
}

/** The sole mutable working copy for a definition. */
export interface PlaybookDefinitionDraft {
  id: string;
  definitionId: string;
  /** Candidate number the next successful publish will freeze. */
  nextVersionNumber: number;
  graph: PlaybookGraph;
  updatedAt: string;
}

/** Immutable history row for lifecycle actions and the version list. */
export interface PlaybookPublishedVersionSummary {
  id: string;
  definitionId: string;
  versionNumber: number;
  status: PlaybookVersionStatus;
  publishedBy: string | null;
  publishedAt: string | null;
}

export interface PlaybookDefinitionListResult {
  definitions: PlaybookDefinitionSummary[];
}

/** Definition editor read model: identity, retained draft, and numbered history. */
export interface PlaybookDefinitionDetail {
  definition: PlaybookDefinition;
  draft: PlaybookDefinitionDraft;
  versions: PlaybookPublishedVersionSummary[];
  currentPublishedVersionId: string | null;
}

export interface PlaybookDefinitionDraftResponse {
  definition: PlaybookDefinition;
  draft: PlaybookDefinitionDraft;
}

/** Confirms both the frozen published copy and the retained working draft. */
export interface PlaybookPublishResponse {
  publishedVersion: PlaybookPublishedVersionSummary;
  draft: PlaybookDefinitionDraft;
  currentPublishedVersionId: string;
}

export interface PlaybookDeprecateVersionResponse {
  version: PlaybookPublishedVersionSummary;
  currentPublishedVersionId: string | null;
}

/**
 * Start a run against a project-scoped definition. An explicit pin requires both
 * `definitionVersionId` and a non-blank `versionPinReason`.
 */
export interface StartRunRequest {
  project: string;
  definitionId: string;
  definitionVersionId?: string;
  versionPinReason?: string;
  runInput?: Record<string, unknown>;
}

export interface DesignDocValidationRunInput {
  documentType: 'design_doc';
  documentId: string;
  validationThreadId: string;
  ownerUserId: string;
}

/** Makes the resolved version pin visible to the caller. */
export interface StartRunResult {
  runId: string;
  status: PlaybookRunStatus;
  definitionVersionId: string;
}

/** Per-project Playbook concurrency limits (Part 4 item #12). Each override must sit in its range. */
export const PLAYBOOK_RUN_LIMIT_RANGES = {
  maxActiveExecutionRuns: { min: 1, max: 100 },
  maxHumanWaitingRuns: { min: 5, max: 500 },
  maxQueuedRuns: { min: 1, max: 500 },
} as const;

export interface PlaybookRunLimits {
  maxActiveExecutionRuns: number;
  maxHumanWaitingRuns: number;
  maxQueuedRuns: number;
}

export interface PlaybookRunLimitsView {
  project: string;
  /** The limits the engine uses now. */
  limits: PlaybookRunLimits;
  /** The built-in values, for comparison. */
  defaults: PlaybookRunLimits;
  /** True when a Platform Admin has saved an override for this project. */
  overridden: boolean;
  /** Runs counted against the limits right now. */
  usage: { transitioning: number; aiParked: number; humanParked: number; queued: number };
  updatedBy: string | null;
  updatedAt: string | null;
}