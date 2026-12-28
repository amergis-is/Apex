/**
 * The `interactive-agent` step type (human-in-the-loop Agent task).
 *
 * The step parks while the assignee chats through the shared Chat Harness. The assignee
 * normally approves a checked proposal here. A task with `handoffToGate` completes on a checked
 * proposal and leaves the decision to the next gate.
 *
 * Every later call here finds its step by the draft kept on the row, so an autonomous `cursor-agent`
 * step is never touched.
 */
import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { skillNameFromPath } from '../../../shared/skillPaths';
import { db } from '../../db/drizzle';
import { agentRuns, playbookRuns, playbookStepRuns, playbookTeamsThreads } from '../../db/schema';
import { enqueue, requestCancel } from '../agentRunLifecycleService';
import { durableInteractiveTurnService } from '../durableInteractiveTurnService';
import { getDefaultModel } from '../appSettingsService';
import {
  cancelRun,
  closeThread,
  createThread,
  ensureThreadHarnessArea,
  getThread,
} from '../chatAgentService';
import {
  registerAreaHooks,
  type ChatHarnessAreaHooks,
  type HarnessAdmitSendResult,
} from '../chatHarness/areaHooks';
import { getAreaProfile } from '../chatHarness/areaProfiles';
import { isFeatureEnabled } from '../featureFlagService';
import { resolveCursorModelChoice } from '../modelsService';
import { createNotification } from '../notificationService';
import { assertAgentTaskConfigForMode, assertAgentTaskHandoffTarget } from '../playbookAgentTaskMode';
import { DELIVERY_DOCUMENTS_KIND } from '../playbookDeliveryDocuments';
import { iterationIndex } from '../playbookLoopCursor';
import { sendTeamsProposal, sendTeamsText } from '../teamsBotService';
import { buildProposalCardTokens } from '../playbookGateCardToken';
import {
  loadPlaybookSkillCompanions,
  loadPlaybookSkillContent,
  PlaybookExecutionCapabilityError,
  playbookSkillPath,
  resolvePlaybookAgentRunPolicy,
} from '../playbookExecutionCapabilityService';
import {
  PlaybookMcpCapabilityError,
  resolvePlaybookMcpCapability,
} from '../playbookMcpCapabilityService';
import { apexUserIdForEmail } from '../playbookAssigneeService';
import { loadStoredProjectSkill, projectSkillVersionIdFromPath } from '../playbookProjectSkillService';
import { getSkillConfig } from '../projectSettingsService';
import { getUserPermissions } from '../rbacService';
import { isSuperAdminUserId } from '../../utils/superAdminUser';
import type { ExecutionSnapshot } from '../../../shared/types/agentRunLifecycle';
import type { ChatAttachment } from '../../../shared/types/chat';
import type { HarnessReceiptReason } from '../../../shared/types/chatHarness';
import type { CursorAgentStepConfig, PlaybookStepChatSettings } from '../../../shared/types/playbook';
import type { PlaybookAgentRunPolicy } from '../../../shared/types/playbookExecutionCapability';
import { insertMessage } from '../chatThreadRepository';
import { extractOutcome, promptWithOutcomes } from './agentOutcome';
import { promptWithProposalInstruction } from './proposalMarker';
import { readInteractiveRunReply, readV2ScorecardFiles } from './v2StepArtifacts';
import { parseStepInput, parseStepOutput } from './descriptorValidation';
import {
  checkInteractiveProposal,
  draftAfterTurn,
  handoffProposalOutput,
  isInteractiveStepDraft,
  type InteractiveStepDraft,
} from './interactiveProposal';
import { assertSkillAllowed, resolveDeadlineMs } from './registry';
import { workItemPromptSection } from './workItemContext';
import {
  deadlineFromNow,
  failStepRun,
  resumeStepRun,
  suspendStepRun,
  type PlaybookStepExecutionContext,
  type PlaybookStepOutcome,
} from './stepRuns';

const STEP_TYPE = 'interactive-agent';
const LEGACY_CHAT_STEP_TYPE = 'cursor-agent';
const isChatStepType = (stepType: string): boolean =>
  stepType === STEP_TYPE || stepType === LEGACY_CHAT_STEP_TYPE;
const V2_TRANSPORT_FLAG = 'ai-runs-v2-transport';
const DAY_MS = 24 * 60 * 60 * 1000;
const ATTACHMENT_ONLY_MESSAGE = 'Please use the attached files as additional context.';
const STEP_HARNESS = {
  area: 'playbook-step',
  version: getAreaProfile('playbook-step').version,
} as const;

type AgentTaskChatErrorCode = 'invalid' | 'read-only' | 'turn-running';

export class AgentTaskChatError extends Error {
  constructor(message: string, readonly code: AgentTaskChatErrorCode = 'invalid') {
    super(message);
    this.name = 'AgentTaskChatError';
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function draftRecord(draft: InteractiveStepDraft): Record<string, unknown> {
  return { ...draft } as Record<string, unknown>;
}

async function assigneeCanRun(userId: string, project: string): Promise<boolean> {
  if (await isSuperAdminUserId(userId)) return true;
  const permissions = await getUserPermissions(userId, project);
  return permissions.has('playbooks:run');
}

/** The Apex account the step is assigned to. An email assignee must have signed in to Apex. */
async function resolveAssigneeUserId(config: CursorAgentStepConfig): Promise<string> {
  if (config.assigneeUserId) return config.assigneeUserId;
  const email = config.assigneeEmail?.trim() ?? '';
  if (!email) {
    throw new AgentTaskChatError(
      'This Agent task uses an interactive Skill, so it needs an assignee to chat with the agent.',
    );
  }
  const userId = await apexUserIdForEmail(email);
  if (!userId) {
    throw new AgentTaskChatError(
      `${email} has not signed in to Apex yet. They need to sign in once before this step can start.`,
    );
  }
  return userId;
}

async function isV2TransportEnabled(userId: string, project: string): Promise<boolean> {
  return isFeatureEnabled(V2_TRANSPORT_FLAG, { userId, project });
}

/** The author's model is fixed. Without one, the sender's choice comes before the defaults. */
async function resolveTurnModel(
  config: CursorAgentStepConfig,
  projectDefault: string | null | undefined,
  requested?: string,
): Promise<string> {
  return config.model?.trim()
    || requested?.trim()
    || projectDefault?.trim()
    || (await getDefaultModel());
}

/** What the composer may offer this viewer. It follows the same rules the next turn will. */
export async function interactiveChatSettings(input: {
  project: string;
  stepInput: unknown;
  assigneeUserId: string;
  viewerUserId: string;
}): Promise<Omit<PlaybookStepChatSettings, 'assigneeName'>> {
  const config = (input.stepInput ?? {}) as CursorAgentStepConfig;
  const [skillConfig, attachmentsSupported] = await Promise.all([
    getSkillConfig(input.project),
    isV2TransportEnabled(input.assigneeUserId, input.project),
  ]);
  return {
    model: await resolveTurnModel(config, skillConfig?.defaultModel),
    modelLocked: Boolean(config.model?.trim()),
    attachmentsSupported,
    viewerCanSend: input.viewerUserId === input.assigneeUserId,
  };
}

async function routeTurnThroughInteractive(input: {
  turnId?: string;
  attachments?: ReadonlyArray<ChatAttachment>;
  userId: string;
  threadId: string;
  message: string;
  prompt: string;
  model: string;
  skillContent: string;
  skillCompanions: Array<{ path: string; content: string }>;
  policy: PlaybookAgentRunPolicy;
}): Promise<string | null> {
  const accepted = await durableInteractiveTurnService.admit({
    turnId: input.turnId ?? randomUUID(),
    threadId: input.threadId,
    userId: input.userId,
    workflowClass: 'playbook-step',
    text: input.message,
    ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    promptOverride: input.prompt,
    modelOverride: input.model,
    frozenSkillOverride: {
      name: skillNameFromPath(input.policy.skill.path) ?? 'playbook-skill',
      path: input.policy.skill.path,
      sha256: input.policy.skill.sha256,
      content: input.skillContent,
      ...(input.skillCompanions.length ? { companions: input.skillCompanions } : {}),
    },
    playbookAgentPolicy: input.policy,
  });
  return accepted?.runId ?? null;
}

async function lastReply(threadId: string, currentTurnOnly: boolean): Promise<{ text: string; outcome?: string } | null> {
  const thread = await getThread(threadId);
  for (const message of [...(thread?.messages ?? [])].reverse()) {
    if (message.hidden) continue;
    if (currentTurnOnly && message.role === 'user') break;
    if (currentTurnOnly && message.toolName) continue;
    if (message.role === 'agent' && message.text.trim()) return extractOutcome(message.text);
  }
  return null;
}

/**
 * A UUID that is the same every time for the same seed. The chat's message ids are UUID columns,
 * and a repeated write of one turn must store one row, not two.
 */
export function stableMessageId(seed: string): string {
  const hex = createHash('sha256').update(seed).digest('hex').slice(0, 32);
  const variant = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `${variant}${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/**
 * Writes one side of the chat into the thread. A V2 turn runs on a worker that never writes the
 * thread, so without this the chat has no record of what the assignee or the agent said. The id is
 * kept stable by the caller, so writing the same message twice stores it once.
 */
async function recordThreadMessage(
  threadId: string,
  message: { id: string; role: 'user' | 'agent'; text: string; ts: string },
): Promise<void> {
  try {
    await insertMessage(threadId, message);
  } catch (error) {
    console.warn(`[playbook] could not record a chat message on thread ${threadId}:`, error);
  }
}

/**
 * The agent's reply to a finished turn. The interactive runtime saves the reply with the run and in
 * the thread. A V2 document worker keeps it as an artifact and writes nothing to the thread, so the
 * artifact is read and copied into the thread for the chat and for the next turn. A run on the
 * in-process path already wrote the thread.
 */
async function turnReply(
  agentRunId: string,
  threadId: string,
  handoff: boolean,
): Promise<{ text: string; outcome?: string } | null> {
  const interactive = await readInteractiveRunReply(agentRunId);
  // No artifact follows an interactive run, so waiting for one would hold the step forever.
  if (interactive) {
    return interactive.text ? extractOutcome(interactive.text) : lastReply(threadId, true);
  }

  let files: Awaited<ReturnType<typeof readV2ScorecardFiles>>;
  try {
    files = await readV2ScorecardFiles(agentRunId);
  } catch (error) {
    if (handoff) throw error; // Retry the same turn; never substitute an earlier proposal.
    console.warn(`[playbook] could not read the reply artifact of run ${agentRunId}:`, error);
  }
  const artifact = files?.reply?.trim();
  if (artifact) {
    await recordThreadMessage(threadId, {
      id: stableMessageId(`${agentRunId}:reply`),
      role: 'agent',
      text: artifact,
      ts: nowIso(),
    });
    return extractOutcome(artifact);
  }
  if (handoff && files) {
    // The terminal event can precede the manifest. Leave the correlation for the sweep.
    if (files.reply === undefined) throw new AgentTaskChatError('The reply artifact is not available yet.');
    return null; // V2 writes the reply to its own artifact, not the thread.
  }
  return lastReply(threadId, handoff);
}

/**
 * Entry point for the `interactive-agent` step type. Validates skill & capability policy, then
 * opens the interactive chat with the assigned user.
 */
export async function executeInteractiveAgentStep(
  context: PlaybookStepExecutionContext,
): Promise<PlaybookStepOutcome> {
  const config = parseStepInput<CursorAgentStepConfig>(STEP_TYPE, context.config);
  const graphNodeId = iterationIndex(context.stepId).baseId;
  assertAgentTaskConfigForMode(graphNodeId, context.config, 'interactive');
  if (config.handoffToGate) {
    assertAgentTaskHandoffTarget(context.graph, graphNodeId, config.handoffToGate);
  }
  if (config.skillPath) assertSkillAllowed(STEP_TYPE, config.skillPath);
  const skillPath = playbookSkillPath(config.skillPath);
  const mcpCapability = resolvePlaybookMcpCapability(config.mcpProfile);
  if (config.mcpProfile !== undefined && mcpCapability.mode !== 'read') {
    throw new PlaybookMcpCapabilityError(context.stepId, config.mcpProfile, mcpCapability.mode);
  }

  const skillConfig = await getSkillConfig(context.project);
  const versionId = projectSkillVersionIdFromPath(skillPath);
  const stored = versionId ? await loadStoredProjectSkill(versionId) : null;
  const skillContent = stored?.content ?? await loadPlaybookSkillContent(skillPath);
  const resolvedPolicy = resolvePlaybookAgentRunPolicy({
    nodeId: context.stepId,
    skillPath,
    skillContent,
    mcpProfile: config.mcpProfile,
    readOnlyHandoff: Boolean(config.handoffToGate || config.reviewByInitiator),
    repository: skillConfig?.skillRepo ?? context.project,
    provider: skillConfig?.skillProvider,
    enforce: true,
    ...(stored && versionId
      ? { bundle: { skillVersionId: versionId, companions: stored.companions } }
      : {}),
  });
  const frozenPolicy = context.graph?.nodes.find(
    (node) => node.id === graphNodeId,
  )?.agentPolicy;
  if (
    frozenPolicy
    && (
      frozenPolicy.skill.path !== resolvedPolicy.skill.path
      || frozenPolicy.skill.sha256 !== resolvedPolicy.skill.sha256
      || (
        (frozenPolicy.bundleSha256 ?? resolvedPolicy.bundleSha256) !== undefined
        && frozenPolicy.bundleSha256 !== resolvedPolicy.bundleSha256
      )
    )
  ) {
    throw new PlaybookExecutionCapabilityError(
      `The published capability policy for step "${context.stepId}" no longer matches its Skill.`,
    );
  }

  let prompt = config.prompt;
  try {
    const section = await workItemPromptSection(context);
    if (section) prompt = `${prompt}\n\n${section}`;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    prompt = `${prompt}\n\n## Azure DevOps work item\n\nApex could not read the work item for this run: ${reason}`;
  }

  return startAgentTaskChat({
    context,
    config,
    skillConfig,
    prompt,
  });
}

/**
 * Opens the chat for an `interactive-agent` step. The caller has already validated
 * the Skill, resolved the policy and compared it with the one frozen at publish.
 */
export async function startAgentTaskChat(input: {
  context: PlaybookStepExecutionContext;
  config: CursorAgentStepConfig;
  skillConfig: Awaited<ReturnType<typeof getSkillConfig>>;
  /** The step prompt, with any work item section the caller added. */
  prompt: string;
}): Promise<PlaybookStepOutcome> {
  const { context, config, skillConfig } = input;
  const assigneeUserId = config.handoffToGate || config.reviewByInitiator
    ? context.initiatorUserId : await resolveAssigneeUserId(config);
  if (!(await assigneeCanRun(assigneeUserId, context.project))) {
    throw new AgentTaskChatError(
      `${config.assigneeEmail ?? `Assignee ${assigneeUserId}`} cannot run Playbooks in ${context.project}.`,
    );
  }

  const deadlineMs = resolveDeadlineMs(STEP_TYPE, config.deadlineMs, { interactive: true });
  const expiresAt = deadlineFromNow(deadlineMs);
  const model = await resolveTurnModel(config, skillConfig?.defaultModel);
  const thread = await createThread(
    assigneeUserId,
    {
      project: context.project,
      repo: skillConfig?.skillRepo ?? context.project,
      branch: skillConfig?.skillBranch ?? 'main',
      skillProvider: skillConfig?.skillProvider,
      skillPath: config.skillPath,
      freeformContext: input.prompt,
      model,
      playbookMcpProfile: config.mcpProfile,
    },
    { skipAutoKickoff: true, harness: STEP_HARNESS },
  );

  await suspendStepRun({
    stepRunId: context.stepRunId,
    expiresAt,
    resumeToken: thread.id,
  });
  const draft: InteractiveStepDraft = {
    threadId: thread.id,
    assigneeUserId,
    turnCount: 0,
    ...(config.handoffToGate ? { handoffToGate: config.handoffToGate, awaitingFirstReply: true } : {}),
    rejectedRevisions: 0,
    proposalText: null,
    proposalOutcome: null,
    proposalOk: false,
    proposalReason: null,
    kind: config.proposalKind ?? null,
    outcomes: config.outcomes ?? [],
    lastTurnError: null,
  };
  await db.update(playbookStepRuns)
    .set({ outputInline: draftRecord(draft), updatedAt: nowIso() })
    .where(and(eq(playbookStepRuns.id, context.stepRunId), eq(playbookStepRuns.status, 'suspended')));

  // The step's own prompt is the assignee's opening message, so the agent starts without waiting.
  // A turn that cannot start must not fail the step: the assignee sees why and sends a message.
  try {
    await launchInteractiveTurn({
      stepRunId: context.stepRunId,
      stepId: context.stepId,
      project: context.project,
      threadId: thread.id,
      userId: assigneeUserId,
      message: input.prompt,
      config,
    });
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).replace(/[.\s]+$/, '');
    console.warn(`[playbook] first interactive turn could not start for ${context.stepRunId}: ${reason}`);
    await db.update(playbookStepRuns)
      .set({
        outputInline: draftRecord({
          ...draft,
          lastTurnError: `The agent could not start from the step's prompt: ${reason}. Send a message to try again.`,
        }),
        updatedAt: nowIso(),
      })
      .where(and(
        eq(playbookStepRuns.id, context.stepRunId), eq(playbookStepRuns.status, 'suspended'),
        isNull(playbookStepRuns.agentRunId), eq(playbookStepRuns.outputInline, draftRecord(draft)),
      ));
  }

  const node = context.graph?.nodes.find((candidate) => candidate.id === context.stepId);
  await createNotification(
    assigneeUserId,
    {
      type: 'user-action',
      title: `Chat needed: ${node?.title?.trim() || 'An interactive Agent task'}`,
      body: config.handoffToGate
        ? 'Chat with the agent to prepare a proposal for the next approval gate.'
        : 'A Playbook run is waiting for you to chat with an agent and approve its result.',
      link: `/playbooks/runs/${context.runId}`,
    },
    {
      dedupeKey: `playbook-interactive-open:${context.stepRunId}`,
      // Records which Teams message asked for the chat, so a text reply can find this step.
      onTeamsSent: async ({ activityId, conversationId }) => {
        await db.insert(playbookTeamsThreads).values({
          teamsActivityId: activityId,
          conversationId,
          userOid: assigneeUserId,
          runId: context.runId,
          stepRunId: context.stepRunId,
          chatThreadId: thread.id,
        }).onConflictDoNothing();
      },
    },
  ).catch((error: unknown) => {
    console.warn(`[playbook] interactive open notice failed for ${context.stepRunId}:`, error);
  });

  return { kind: 'suspended', expiresAt };
}

/** A caller that knows the request's project passes it, so a step of another project is not found. */
async function loadOpenStep(stepRunId: string, runId: string, project?: string) {
  const [row] = await db
    .select({
      id: playbookStepRuns.id,
      runId: playbookStepRuns.runId,
      stepId: playbookStepRuns.stepId,
      stepType: playbookStepRuns.stepType,
      status: playbookStepRuns.status,
      agentRunId: playbookStepRuns.agentRunId,
      resumeToken: playbookStepRuns.resumeToken,
      outputInline: playbookStepRuns.outputInline,
      inputInline: playbookStepRuns.inputInline,
      project: playbookRuns.project,
    })
    .from(playbookStepRuns)
    .innerJoin(playbookRuns, eq(playbookStepRuns.runId, playbookRuns.id))
    .where(and(eq(playbookStepRuns.id, stepRunId), eq(playbookStepRuns.runId, runId)))
    .limit(1);
  if (!row || (project !== undefined && row.project !== project)) return null;
  return row;
}

function draftOf(output: unknown): InteractiveStepDraft {
  if (!isInteractiveStepDraft(output)) {
    throw new AgentTaskChatError('This Agent task has no chat to continue.');
  }
  return output;
}

export async function sendInteractiveTurn(input: {
  runId: string;
  stepRunId: string;
  userId: string;
  message: string;
  attachments?: ReadonlyArray<ChatAttachment>;
  /** Ignored when the Playbook author set the step's model. */
  model?: string;
  /** The request's project. The step must belong to it. */
  project?: string;
  /** Repeating a turn id returns the run it already started. */
  turnId?: string;
}): Promise<{ runId: string }> {
  const message = input.message.trim()
    || (input.attachments?.length ? ATTACHMENT_ONLY_MESSAGE : '');
  if (!message) throw new AgentTaskChatError('A chat message is required.');
  let row = await loadOpenStep(input.stepRunId, input.runId, input.project);
  if (!row || !isChatStepType(row.stepType) || row.status !== 'suspended') {
    throw new AgentTaskChatError('This step is not waiting for a chat turn.');
  }
  let draft = draftOf(row.outputInline);
  if (draft.assigneeUserId !== input.userId) {
    throw new AgentTaskChatError('Only the assignee can chat on this step.', 'read-only');
  }
  if (!(await assigneeCanRun(input.userId, row.project))) {
    await failStepRun({
      stepRunId: row.id,
      reason: 'The assignee can no longer run Playbooks in this project.',
    });
    await db.update(playbookRuns)
      .set({ status: 'failed', completedAt: nowIso(), updatedAt: nowIso() })
      .where(and(eq(playbookRuns.id, row.runId), eq(playbookRuns.status, 'suspended')));
    throw new AgentTaskChatError('The assignee can no longer run Playbooks in this project.', 'read-only');
  }
  if (row.agentRunId) {
    const held = await loadHeldRun(row.agentRunId);
    if (input.turnId && held?.clientTurnId === input.turnId) return { runId: row.agentRunId };
    // The run can end a moment before its end is recorded on the step. Record it now, so a message
    // sent in that moment is not refused.
    if (!held || !(await recordEndedRun(row.id, row.agentRunId, held.status))) {
      throw new AgentTaskChatError('A turn is already running.', 'turn-running');
    }
    row = await loadOpenStep(input.stepRunId, input.runId, input.project);
    if (!row || row.status !== 'suspended') {
      throw new AgentTaskChatError('This step is not waiting for a chat turn.');
    }
    draft = draftOf(row.outputInline);
    if (row.agentRunId) throw new AgentTaskChatError('A turn is already running.', 'turn-running');
  }

  const threadId = row.resumeToken || draft.threadId;
  await ensureThreadHarnessArea(threadId, STEP_HARNESS);
  const runId = await launchInteractiveTurn({
    stepRunId: row.id,
    stepId: row.stepId,
    project: row.project,
    threadId,
    userId: input.userId,
    message,
    attachments: input.attachments,
    model: input.model,
    turnId: input.turnId,
    requesterReply: Boolean(draft.awaitingFirstReply),
    config: parseStepInput<CursorAgentStepConfig>(STEP_TYPE, (row.inputInline ?? {}) as Record<string, unknown>),
  });
  return { runId };
}

async function loadHeldRun(agentRunId: string) {
  const [run] = await db
    .select({ clientTurnId: agentRuns.clientTurnId, status: agentRuns.status })
    .from(agentRuns)
    .where(eq(agentRuns.id, agentRunId))
    .limit(1);
  return run;
}

/** Returns false when the run is still going, or when its reply cannot be read yet. */
async function recordEndedRun(stepRunId: string, agentRunId: string, status: string): Promise<boolean> {
  if (status !== 'completed' && status !== 'failed' && status !== 'cancelled') return false;
  try {
    await recordInteractiveTurnFinished({
      stepRunId,
      agentRunId,
      ...(status === 'completed' ? {} : { failedReason: `Agent run ${agentRunId} ended as ${status}.` }),
    });
    return true;
  } catch (error) {
    console.warn(`[playbook] could not record ended run ${agentRunId} on step ${stepRunId}:`, error);
    return false;
  }
}

/**
 * Records the run on the step, so its end can be matched back to the step. Returns false when the
 * step has moved or another run holds it. Claiming the same run twice succeeds, because one command
 * can be delivered twice, unless the caller needs the step to be free.
 */
async function claimTurn(input: {
  stepRunId: string;
  agentRunId: string;
  requesterReply?: boolean;
  mustBeFree?: boolean;
}): Promise<boolean> {
  const free = isNull(playbookStepRuns.agentRunId);
  const claimed = await db.update(playbookStepRuns)
    .set({
      agentRunId: input.agentRunId, updatedAt: nowIso(),
      ...(input.requesterReply ? { outputInline: sql`${playbookStepRuns.outputInline} - 'awaitingFirstReply'` } : {}),
    })
    .where(and(
      eq(playbookStepRuns.id, input.stepRunId),
      eq(playbookStepRuns.status, 'suspended'),
      input.mustBeFree ? free : or(free, eq(playbookStepRuns.agentRunId, input.agentRunId)),
    ))
    .returning({ id: playbookStepRuns.id });
  return claimed.length > 0;
}

/** Stops a run that no step recorded. Its reply would reach nobody. */
async function cancelUnclaimedRun(agentRunId: string): Promise<void> {
  try {
    // The V2 orchestrator ends the run itself after it reads this flag, also before dispatch.
    const flagged = await db.update(agentRuns)
      .set({ cancelRequested: true, cancelState: 'requested', updatedAt: nowIso() })
      .where(and(
        eq(agentRuns.id, agentRunId),
        eq(agentRuns.transportVersion, 'dapr-actor-v2'),
        inArray(agentRuns.status, ['queued', 'dispatched', 'running']),
      ))
      .returning({ id: agentRuns.id });
    if (flagged.length === 0) await requestCancel(agentRunId);
  } catch (error) {
    console.error(`[playbook] could not cancel unclaimed agent run ${agentRunId}:`, error);
  }
}

/**
 * Starts one agent turn on the step's thread and records it on the step. The caller has checked
 * that the step is parked, open to messages, and has no turn running.
 */
async function launchInteractiveTurn(input: {
  stepRunId: string;
  stepId: string;
  project: string;
  threadId: string;
  userId: string;
  message: string;
  attachments?: ReadonlyArray<ChatAttachment>;
  model?: string;
  turnId?: string;
  requesterReply?: boolean;
  config: CursorAgentStepConfig;
}): Promise<string> {
  const { config, message, threadId } = input;
  const row = { id: input.stepRunId, stepId: input.stepId, project: input.project };
  const viaV2 = await isV2TransportEnabled(input.userId, row.project);
  if (!viaV2 && input.attachments?.length) {
    throw new AgentTaskChatError(
      'This chat cannot take files yet. Remove the files and send the message again.',
    );
  }
  const skillPath = playbookSkillPath(config.skillPath);
  const skillConfig = await getSkillConfig(row.project);
  const versionId = projectSkillVersionIdFromPath(skillPath);
  const stored = versionId ? await loadStoredProjectSkill(versionId) : null;
  const skillContent = stored?.content ?? await loadPlaybookSkillContent(skillPath);
  const skillCompanions = stored
    ? stored.companions.map((companion) => ({ path: companion.path, content: companion.content }))
    : await loadPlaybookSkillCompanions(skillPath);
  const policy = resolvePlaybookAgentRunPolicy({
    nodeId: row.stepId,
    skillPath,
    skillContent,
    mcpProfile: config.mcpProfile,
    readOnlyHandoff: Boolean(config.handoffToGate || config.reviewByInitiator),
    repository: skillConfig?.skillRepo ?? row.project,
    provider: skillConfig?.skillProvider,
    enforce: true,
    ...(stored && versionId
      ? { bundle: { skillVersionId: versionId, companions: stored.companions } }
      : {}),
  });
  const prompt = promptWithOutcomes(promptWithProposalInstruction(message), config.outcomes);
  let model = await resolveTurnModel(config, skillConfig?.defaultModel, input.model);

  let agentRunId: string | null = null;
  if (viaV2) {
    agentRunId = await routeTurnThroughInteractive({
      turnId: input.turnId,
      attachments: input.attachments,
      userId: input.userId,
      threadId,
      message,
      prompt,
      model,
      skillContent,
      skillCompanions,
      policy,
    });
    if (!agentRunId) throw new AgentTaskChatError('The agent runtime could not start this turn.');
  } else {
    // Admission replaces an unavailable model on the V2 path. This path has no such step.
    if (input.model?.trim() && !config.model?.trim()) {
      model = (await resolveCursorModelChoice(model, undefined)).model;
    }
    const snapshot: ExecutionSnapshot = {
      prompt,
      model,
      workspaceRef: threadId,
      workflowClass: 'playbook-step',
      skillPath,
      skillContent,
      skillSha256: policy.skill.sha256,
      projectId: row.project,
      threadId,
      playbookAgentPolicy: policy,
    };
    ({ runId: agentRunId } = await enqueue({
      threadId,
      projectId: row.project,
      snapshot,
      timeoutAt: deadlineFromNow(60 * 60 * 1000),
      lane: 'background',
    }));
  }

  let claimed = false;
  try {
    claimed = await claimTurn({
      stepRunId: row.id, agentRunId, requesterReply: input.requesterReply,
    });
  } finally {
    if (!claimed) await cancelUnclaimedRun(agentRunId);
  }
  if (!claimed) throw new AgentTaskChatError('A turn is already running.', 'turn-running');
  return agentRunId;
}

/** The step that is waiting on this chat thread, or null when none is. */
async function findOpenStepByThread(threadId: string) {
  const [row] = await db
    .select({
      id: playbookStepRuns.id,
      runId: playbookStepRuns.runId,
      agentRunId: playbookStepRuns.agentRunId,
      outputInline: playbookStepRuns.outputInline,
      project: playbookRuns.project,
    })
    .from(playbookStepRuns)
    .innerJoin(playbookRuns, eq(playbookStepRuns.runId, playbookRuns.id))
    .where(and(
      eq(playbookStepRuns.resumeToken, threadId),
      inArray(playbookStepRuns.stepType, [STEP_TYPE, LEGACY_CHAT_STEP_TYPE]),
      eq(playbookStepRuns.status, 'suspended'),
    ))
    .limit(1);
  return row && isInteractiveStepDraft(row.outputInline)
    ? { ...row, assigneeUserId: row.outputInline.assigneeUserId }
    : null;
}

const READ_ONLY: { rejectReason: HarnessReceiptReason } = {
  rejectReason: 'You have read-only access to this chat',
};
const TURN_RUNNING: { rejectReason: HarnessReceiptReason } = {
  rejectReason: 'Wait for this reply to finish',
};
const NOT_REACHED: { rejectReason: HarnessReceiptReason } = {
  rejectReason: 'Did not reach the agent',
};

/** The harness receipt for a refused turn. An unknown error is thrown again for the handler. */
function rejectionFor(error: unknown): HarnessAdmitSendResult {
  if (error instanceof AgentTaskChatError) {
    if (error.code === 'read-only') return READ_ONLY;
    return error.code === 'turn-running' ? TURN_RUNNING : NOT_REACHED;
  }
  const code = (error as { code?: unknown } | null)?.code;
  if (code === 'THREAD_ACTIVE_TURN') return TURN_RUNNING;
  if (code === 'TURN_ID_CONFLICT') return { rejectReason: 'Command id already used' };
  throw error;
}

/**
 * The step follows its turn only through `agentRunId`, so every harness command that starts a run
 * on this thread must record that run on the step or be refused.
 */
export const playbookStepAreaHooks: ChatHarnessAreaHooks = {
  async admitSend(command) {
    const step = await findOpenStepByThread(command.threadId);
    if (!step) return READ_ONLY;
    try {
      return await sendInteractiveTurn({
        runId: step.runId,
        stepRunId: step.id,
        userId: command.userId,
        message: command.text,
        attachments: command.attachments,
        model: command.model,
        turnId: command.commandId,
      });
    } catch (error) {
      return rejectionFor(error);
    }
  },

  // A summary run is not a step turn: it has no Skill, no policy, and no reply to record.
  beforeSummarize: () => ({ rejectReason: 'Could not summarize this conversation' }),

  // A retry runs the same run id again from its frozen specification, so the prompt, Skill, model,
  // and policy stay as sent. The step must hold that run id before the run starts.
  async beforeRetry(command) {
    const step = await findOpenStepByThread(command.threadId);
    if (
      !step
      || step.assigneeUserId !== command.userId
      || !(await assigneeCanRun(command.userId, step.project))
    ) return READ_ONLY;
    if (step.agentRunId) return TURN_RUNNING;
    const [run] = await db
      .select({ threadId: agentRuns.threadId, snapshot: agentRuns.executionSnapshot })
      .from(agentRuns)
      .where(eq(agentRuns.id, command.targetRunId))
      .limit(1);
    const snapshot = run?.snapshot as { playbookAgentPolicy?: unknown } | null | undefined;
    if (run?.threadId !== command.threadId || !snapshot?.playbookAgentPolicy) return NOT_REACHED;
    const claimed = await claimTurn({
      stepRunId: step.id, agentRunId: command.targetRunId, mustBeFree: true,
    });
    if (!claimed) return TURN_RUNNING;
    return {
      onRetryFailed: async () => {
        await db.update(playbookStepRuns)
          .set({ agentRunId: null, updatedAt: nowIso() })
          .where(and(
            eq(playbookStepRuns.id, step.id),
            eq(playbookStepRuns.agentRunId, command.targetRunId),
          ));
      },
    };
  },

  // The sweep can see the old failure and free the step just before the retry starts.
  async afterRetryAccepted(command) {
    let claimed = false;
    try {
      const step = await findOpenStepByThread(command.threadId);
      claimed = step ? await claimTurn({ stepRunId: step.id, agentRunId: command.runId }) : false;
    } finally {
      if (!claimed) await cancelUnclaimedRun(command.runId);
    }
  },
};

registerAreaHooks('playbook-step', playbookStepAreaHooks);

/** Only a checked proposal on a handoff task completes the step. Other turns update the draft. */
export async function recordInteractiveTurnFinished(input: {
  stepRunId: string;
  agentRunId: string;
  threadId?: string | null;
  failedReason?: string;
}): Promise<'recorded' | 'handed-off' | 'stale'> {
  const [row] = await db
    .select({
      outputInline: playbookStepRuns.outputInline,
      resumeToken: playbookStepRuns.resumeToken,
    })
    .from(playbookStepRuns)
    .where(and(
      eq(playbookStepRuns.id, input.stepRunId),
      eq(playbookStepRuns.status, 'suspended'),
      eq(playbookStepRuns.agentRunId, input.agentRunId),
    ))
    .limit(1);
  if (!row || !isInteractiveStepDraft(row.outputInline)) return 'stale';
  const threadId = input.threadId || row.resumeToken || row.outputInline.threadId;
  const typedReview = row.outputInline.kind === DELIVERY_DOCUMENTS_KIND;
  const reply = input.failedReason ? null : await turnReply(input.agentRunId, threadId, Boolean(row.outputInline.handoffToGate) || typedReview);
  // A turn that ends without any text is a failed turn. Recording it as an empty proposal would
  // hide that an agent ran at all.
  const failedReason = input.failedReason
    ?? (reply ? undefined : 'The agent finished without sending a reply. Send a message to continue.');
  const next = draftAfterTurn({
    draft: row.outputInline,
    reply,
    failedReason,
  });
  if (!failedReason && next.handoffToGate && next.proposalOk && next.proposalText) {
    const output = parseStepOutput(STEP_TYPE, {
      threadId: next.threadId,
      completedAt: nowIso(),
      ...handoffProposalOutput(next.proposalText, next.kind),
      ...(next.proposalOutcome ? { outcome: next.proposalOutcome } : {}),
    });
    const moved = await resumeStepRun({ stepRunId: input.stepRunId, expectedTurnRunId: input.agentRunId, output });
    return moved ? 'handed-off' : 'stale';
  }
  const updated = await db.update(playbookStepRuns)
    .set({ agentRunId: null, outputInline: draftRecord(next), updatedAt: nowIso() })
    .where(and(
      eq(playbookStepRuns.id, input.stepRunId),
      eq(playbookStepRuns.status, 'suspended'),
      eq(playbookStepRuns.agentRunId, input.agentRunId),
    ))
    .returning({ id: playbookStepRuns.id });
  if (updated.length > 0) void postTurnToTeams(input.stepRunId, next, reply?.text ?? null, failedReason);
  return updated.length > 0 ? 'recorded' : 'stale';
}

const TEAMS_REPLY_MAX_CHARS = 1500;

/**
 * Posts one finished turn into the assignee's Teams chat. A failed turn sends its reason. A
 * proposal sends its text without the marker line. Fire and forget: sendTeamsText never rejects.
 */
async function postTurnToTeams(
  stepRunId: string,
  next: InteractiveStepDraft,
  replyText: string | null,
  failedReason: string | undefined,
): Promise<void> {
  try {
    if (!failedReason && next.kind === DELIVERY_DOCUMENTS_KIND && next.proposalOk) {
      await sendTeamsText(next.assigneeUserId, 'The agent proposed documents. Open the Playbook Run Console to review the full files.');
      return;
    }
    const body = failedReason ?? next.proposalText ?? replyText;
    if (!body) return;
    const clipped = body.length > TEAMS_REPLY_MAX_CHARS
      ? `${body.slice(0, TEAMS_REPLY_MAX_CHARS - 1).trimEnd()}…`
      : body;
    if (!failedReason && next.proposalText && next.proposalOk) {
      const [scope] = await db
        .select({ runId: playbookStepRuns.runId, project: playbookRuns.project })
        .from(playbookStepRuns)
        .innerJoin(playbookRuns, eq(playbookRuns.id, playbookStepRuns.runId))
        .where(eq(playbookStepRuns.id, stepRunId))
        .limit(1);
      const tokens = scope
        ? buildProposalCardTokens({ project: scope.project, runId: scope.runId, stepRunId })
        : null;
      if (tokens) {
        await sendTeamsProposal(next.assigneeUserId, { text: clipped, tokens });
        return;
      }
      // No signing secret: the card cannot carry working buttons, so the text points to the run console.
      await sendTeamsText(
        next.assigneeUserId,
        `${clipped}\n\nThe agent proposed a result. Approve or reject it in the run console.`,
      );
      return;
    }
    await sendTeamsText(next.assigneeUserId, clipped);
  } catch (error) {
    console.warn(`[playbook] could not post the turn of step ${stepRunId} to Teams:`, error);
  }
}

/**
 * The assignee approves the proposal (the step resumes) or rejects it. A rejection needs feedback:
 * the proposal is dropped, the feedback goes to the agent as the next turn, and the chat stays open.
 */
export async function decideInteractiveProposal(input: {
  runId: string;
  stepRunId: string;
  userId: string;
  decision: 'approved' | 'rejected';
  feedback?: string;
  /** Sent with the feedback of a rejection, as for any other message. */
  attachments?: ReadonlyArray<ChatAttachment>;
  model?: string;
  /** The request's project. The step must belong to it. */
  project?: string;
}): Promise<{ outcome: 'recorded' | 'already-decided'; stepId?: string }> {
  const row = await loadOpenStep(input.stepRunId, input.runId, input.project);
  if (!row || !isChatStepType(row.stepType)) {
    throw new AgentTaskChatError('That step is not an interactive Agent task.');
  }
  if (row.status !== 'suspended') return { outcome: 'already-decided' };
  const draft = draftOf(row.outputInline);
  if (draft.assigneeUserId !== input.userId) {
    throw new AgentTaskChatError('Only the assignee can decide this proposal.');
  }
  if (draft.handoffToGate) {
    throw new AgentTaskChatError('Decide this proposal at the next approval gate.');
  }
  if (draft.kind === DELIVERY_DOCUMENTS_KIND && row.agentRunId) {
    throw new AgentTaskChatError('Wait for the current turn before deciding on the documents.');
  }
  if (!(await assigneeCanRun(input.userId, row.project))) {
    await failStepRun({
      stepRunId: row.id,
      reason: 'The assignee can no longer run Playbooks in this project.',
    });
    throw new AgentTaskChatError('The assignee can no longer run Playbooks in this project.');
  }
  if (input.decision === 'rejected') {
    const feedback = (input.feedback ?? '').trim();
    if (!feedback) throw new AgentTaskChatError('Say what to change before rejecting the proposal.');
    if (row.agentRunId) throw new AgentTaskChatError('A turn is already running.');
    const cleared: InteractiveStepDraft = {
      ...draft,
      rejectedRevisions: draft.rejectedRevisions + 1,
      proposalText: null,
      ...(draft.proposalReportMd ? { proposalReportMd: null } : {}),
      proposalOutcome: null,
      proposalOk: false,
      proposalReason: null,
    };
    await db.update(playbookStepRuns)
      .set({ outputInline: draftRecord(cleared), updatedAt: nowIso() })
      .where(and(
        eq(playbookStepRuns.id, row.id),
        eq(playbookStepRuns.status, 'suspended'),
        isNull(playbookStepRuns.agentRunId),
      ));
    try {
      await sendInteractiveTurn({
        runId: input.runId,
        stepRunId: input.stepRunId,
        userId: input.userId,
        message: feedback,
        attachments: input.attachments,
        model: input.model,
      });
    } catch (error) {
      // The feedback did not start a turn, so the proposal goes back for the assignee to decide.
      await db.update(playbookStepRuns)
        .set({ outputInline: draftRecord(draft), updatedAt: nowIso() })
        .where(and(
          eq(playbookStepRuns.id, row.id),
          eq(playbookStepRuns.status, 'suspended'),
          isNull(playbookStepRuns.agentRunId),
        ));
      throw error;
    }
    return { outcome: 'recorded', stepId: row.stepId };
  }
  const check = checkInteractiveProposal({
    text: draft.proposalText ?? '',
    outcome: draft.proposalOutcome ?? undefined,
    outcomes: draft.outcomes,
    kind: draft.kind,
  });
  if (!check.ok) throw new AgentTaskChatError(check.reason);
  const output = parseStepOutput(STEP_TYPE, {
    threadId: draft.threadId,
    approvedBy: input.userId,
    completedAt: nowIso(),
    ...(draft.kind === DELIVERY_DOCUMENTS_KIND
      ? handoffProposalOutput(draft.proposalText!, draft.kind)
      : { output: draft.proposalText }),
    ...(draft.proposalOutcome ? { outcome: draft.proposalOutcome } : {}),
  });
  const moved = await resumeStepRun({
    stepRunId: row.id, output,
    ...(draft.kind === DELIVERY_DOCUMENTS_KIND ? { expectedIdleDraft: draftRecord(draft) } : {}),
  });
  return moved
    ? { outcome: 'recorded', stepId: row.stepId }
    : { outcome: 'already-decided' };
}

/**
 * Closes the chat threads of a cancelled run. An autonomous Agent task keeps no draft, so it is
 * skipped here; its agent run is cancelled by the cancel path as before.
 */
export async function closeInteractiveThreads(steps: ReadonlyArray<{
  stepType: string;
  resumeToken: string | null;
  outputInline?: unknown;
}>): Promise<void> {
  for (const step of steps) {
    if (!isChatStepType(step.stepType) || !step.resumeToken) continue;
    if (!isInteractiveStepDraft(step.outputInline)) continue;
    await cancelRun(step.resumeToken).catch((error: unknown) => {
      console.warn(`[playbook] interactive turn cancel failed for ${step.resumeToken}:`, error);
    });
    await closeThread(step.resumeToken).catch((error: unknown) => {
      console.warn(`[playbook] interactive thread close failed for ${step.resumeToken}:`, error);
    });
  }
}

/** One notice during the last day before the step expires. */
export async function warnInteractiveExpiring(now: Date): Promise<void> {
  const soon = new Date(now.getTime() + DAY_MS).toISOString();
  const rows = await db
    .select({
      id: playbookStepRuns.id,
      runId: playbookStepRuns.runId,
      outputInline: playbookStepRuns.outputInline,
    })
    .from(playbookStepRuns)
    .where(and(
      inArray(playbookStepRuns.stepType, [STEP_TYPE, LEGACY_CHAT_STEP_TYPE]),
      eq(playbookStepRuns.status, 'suspended'),
    ));
  for (const row of rows) {
    if (!isInteractiveStepDraft(row.outputInline)) continue;
    const [fresh] = await db
      .select({ expiresAt: playbookStepRuns.expiresAt })
      .from(playbookStepRuns)
      .where(eq(playbookStepRuns.id, row.id))
      .limit(1);
    if (!fresh?.expiresAt || fresh.expiresAt <= now.toISOString() || fresh.expiresAt > soon) continue;
    await createNotification(
      row.outputInline.assigneeUserId,
      {
        type: 'user-action',
        title: 'An interactive Agent task expires within a day',
        body: row.outputInline.handoffToGate
          ? 'Finish drafting the proposal or cancel the run before the deadline.'
          : 'Approve a result or cancel the run before the deadline.',
        link: `/playbooks/runs/${row.runId}`,
      },
      { dedupeKey: `playbook-interactive-expiry:${row.id}` },
    ).catch((error: unknown) => {
      console.warn(`[playbook] interactive expiry notice failed for ${row.id}:`, error);
    });
  }
}
