/**
 * The live log for one Playbook step: the agent run's phase plus the agent's thread messages
 * (tool calls, reasoning, replies). Thread messages are written as the agent works, so polling
 * this shows progress while the step is still running.
 */
import { desc, eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { agentRunEvents, agentRuns } from '../db/schema';
import type { ChatMessage } from '../../shared/types/chat';
import type {
  PlaybookStepActivity,
  PlaybookStepActivityEntry,
  PlaybookStepRun,
} from '../../shared/types/playbook';
import { isInteractiveTaskDraft } from '../../shared/utils/playbookAgentTask';
import { hidesProposalJson } from '../../shared/utils/playbookProposalText';
import { stripStreamingRunContextBlock } from '../../shared/utils/playbookRunContextBlock';
import { getThread } from './chatAgentService';
import { HEARTBEAT_STATUS_DETAIL } from './cursorExecutionCore';
import { getDisplayNamesByIds } from './diagramRepository';
import { getRun } from './playbookRunProjectionService';
import { interactiveChatSettings } from './playbookSteps/agentTaskChat';
import { threadConversation } from './playbookSteps/agentTaskConversation';

const MAX_ENTRIES = 300;
/** Streamed replies arrive a few words per event, so read far more rows than entries shown. */
const MAX_EVENT_ROWS = 3000;
/** Turns of an interactive Agent task whose logs the panel shows. */
const MAX_TURN_LOGS = 20;
const MAX_DETAIL_CHARS = 1200;
const MAX_STREAM_CHARS = 12000;

function clip(text: string, max = MAX_DETAIL_CHARS): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

/** Joins two chunks that arrived without their edge spaces, without losing or doubling the space between them. */
export function joinStreamText(previous: string, next: string): string {
  if (!previous) return next;
  if (/\s$/.test(previous) || /^\s/.test(next) || /^[.,;:!?)\]}'"]/.test(next)) return previous + next;
  return `${previous} ${next}`;
}

/** The argument a reader cares about for a tool call: a path, a command, or a query. */
function toolDetail(input: Record<string, unknown> | undefined): string | undefined {
  if (!input) return undefined;
  // A connected tool carries its own name and arguments one level down.
  if (typeof input.toolName === 'string' || typeof input.providerIdentifier === 'string') {
    return toolDetail(input.args && typeof input.args === 'object' ? input.args as Record<string, unknown> : undefined);
  }
  if (Object.keys(input).every((key) => key === 'keys' || key === 'type')) return undefined;
  for (const key of ['path', 'target_file', 'file', 'command', 'query', 'pattern', 'url', 'glob_pattern', 'target']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return clip(value);
  }
  const json = JSON.stringify(input);
  return json === '{}' ? undefined : clip(json);
}

/** `mcp:<name>` for a connected tool, which is how the log and the chat name one. */
function toolTitle(name: unknown, input: Record<string, unknown> | undefined): string {
  const nested = input?.toolName;
  if (typeof nested === 'string' && nested) return `mcp:${nested}`;
  return typeof name === 'string' && name ? name : 'Tool';
}

/** Progress the document worker stored while the agent ran. The chat thread is empty for that lane. */
export function runEventActivityEntries(
  rows: ReadonlyArray<{ eventId: string; detail: string | null; event: unknown; at: string }>,
): PlaybookStepActivityEntry[] {
  const entries: PlaybookStepActivityEntry[] = [];
  // Raw text of each reply or thinking entry, joined across consecutive chunks before clipping.
  const streamed = new Map<PlaybookStepActivityEntry, string>();
  // A tool call reports its start and its end. Both belong to one line.
  const toolCalls = new Map<string, PlaybookStepActivityEntry>();
  for (const row of rows) {
    const event = row.event && typeof row.event === 'object'
      ? row.event as Record<string, unknown>
      : {};
    const type = typeof event.type === 'string' ? event.type : '';
    if (type === 'tool_call' || type === 'tool_status') {
      const input = event.input && typeof event.input === 'object'
        ? event.input as Record<string, unknown>
        : event.args && typeof event.args === 'object'
          ? event.args as Record<string, unknown>
          : undefined;
      const callId = type === 'tool_status' && typeof event.callId === 'string' ? event.callId : '';
      const detail = toolDetail(input);
      const started = callId ? toolCalls.get(callId) : undefined;
      if (started) {
        started.detail ??= detail;
        continue;
      }
      const entry: PlaybookStepActivityEntry = {
        id: row.eventId,
        kind: 'tool',
        title: toolTitle(event.toolName, input),
        detail,
        at: row.at,
      };
      if (callId) toolCalls.set(callId, entry);
      entries.push(entry);
      continue;
    }
    if (type === 'thinking' || type === 'token') {
      const text = typeof event.text === 'string' ? event.text : row.detail;
      if (!text) continue;
      const kind = type === 'thinking' ? 'thinking' : 'message';
      const previous = entries[entries.length - 1];
      if (previous && previous.kind === kind && streamed.has(previous)) {
        // Token rows and numbered thinking rows are exact slices. Older thinking rows lost their spaces.
        const exact = kind === 'message' || event.seq !== undefined;
        streamed.set(previous, exact ? streamed.get(previous)! + text : joinStreamText(streamed.get(previous)!, text));
        continue;
      }
      if (!text.trim()) continue;
      const entry: PlaybookStepActivityEntry = {
        id: row.eventId,
        kind,
        title: kind === 'thinking' ? 'Thinking' : 'Agent',
        at: row.at,
      };
      streamed.set(entry, text);
      entries.push(entry);
      continue;
    }
    if (type === 'error') {
      const text = typeof event.error === 'string' ? event.error : row.detail;
      if (!text?.trim()) continue;
      entries.push({ id: row.eventId, kind: 'error', title: 'Error', detail: clip(text), at: row.at });
      continue;
    }
    if (row.detail?.trim()) {
      const title = clip(row.detail);
      if (title === HEARTBEAT_STATUS_DETAIL) continue;
      const previous = entries[entries.length - 1];
      if (previous?.title === title) continue;
      entries.push({ id: row.eventId, kind: 'status', title, at: row.at });
    }
  }
  for (const [entry, text] of streamed) {
    const detail = clip(stripStreamingRunContextBlock(text), MAX_STREAM_CHARS);
    if (detail) entry.detail = detail;
  }
  // Runs from before this change stored the start of the reply again as a status line.
  const replies = [...streamed.values()].map((text) => text.trim());
  const repeatsReply = (entry: PlaybookStepActivityEntry): boolean =>
    entry.kind === 'status' && entry.title.length > 80 && replies.some((text) => text.startsWith(entry.title));
  return entries
    .filter((entry) => (!streamed.has(entry) || entry.detail) && !repeatsReply(entry))
    .slice(-MAX_ENTRIES);
}

export function threadActivityEntries(messages: readonly ChatMessage[]): PlaybookStepActivityEntry[] {
  const entries: PlaybookStepActivityEntry[] = [];
  for (const message of messages) {
    if (message.hidden) continue;
    if (message.role === 'tool') {
      entries.push({
        id: message.id,
        kind: 'tool',
        title: message.toolName ?? message.text.replace(/^→\s*/, ''),
        detail: toolDetail(message.toolInput),
        at: message.ts,
      });
    } else if (message.role === 'agent' && message.toolName === '_reasoning') {
      entries.push({ id: message.id, kind: 'thinking', title: 'Thinking', detail: clip(message.text), at: message.ts });
    } else if (message.role === 'agent') {
      const text = stripStreamingRunContextBlock(message.text);
      if (!text.trim()) continue;
      entries.push({ id: message.id, kind: 'message', title: 'Agent', detail: clip(text), at: message.ts });
    } else if (message.role === 'user') {
      entries.push({ id: message.id, kind: 'prompt', title: 'Prompt', detail: clip(message.text), at: message.ts });
    } else if (message.role === 'system' && message.text.trim()) {
      entries.push({ id: message.id, kind: 'status', title: clip(message.text), at: message.ts });
    }
  }
  return entries.slice(-MAX_ENTRIES);
}

export { threadConversation };

export function mergeActivityEntries(
  threadEntries: readonly PlaybookStepActivityEntry[],
  runEntries: readonly PlaybookStepActivityEntry[],
): PlaybookStepActivityEntry[] {
  const seen = new Set<string>();
  return [...threadEntries, ...runEntries]
    .filter((entry) => {
      if (seen.has(entry.id)) return false;
      seen.add(entry.id);
      return true;
    })
    .sort((left, right) => left.at.localeCompare(right.at))
    .slice(-MAX_ENTRIES);
}

/** The log lines one agent run recorded. Each run is read on its own so a reply never joins another's. */
async function runEventEntries(runId: string): Promise<PlaybookStepActivityEntry[]> {
  // Newest first, then restored to run order. Reading the oldest rows instead would
  // freeze the log on the first MAX_ENTRIES events of a long run.
  const newestFirst = await db
    .select({
      eventId: agentRunEvents.eventId,
      detail: agentRunEvents.detail,
      event: agentRunEvents.event,
      at: agentRunEvents.eventTimestamp,
    })
    .from(agentRunEvents)
    .where(eq(agentRunEvents.runId, runId))
    .orderBy(desc(agentRunEvents.sequence))
    .limit(MAX_EVENT_ROWS);
  return runEventActivityEntries(newestFirst.reverse());
}

/** Every turn that ran on a chat thread, oldest first. The latest few are enough for a log. */
async function turnRunIdsOnThread(threadId: string): Promise<string[]> {
  const rows = await db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(eq(agentRuns.threadId, threadId))
    .orderBy(desc(agentRuns.queuedAt))
    .limit(MAX_TURN_LOGS);
  return rows.map((row) => row.id).reverse();
}

/** The chat thread of a finished chat step. Completion replaces the draft, but the thread stays. */
function finishedChatThreadId(step: PlaybookStepRun): string | null {
  const chatted = step.stepType === 'interactive-agent'
    || Boolean(step.inputInline?.handoffToGate || step.inputInline?.reviewByInitiator);
  if (!chatted) return null;
  const saved = step.outputInline?.threadId;
  return (typeof saved === 'string' && saved) || step.resumeToken || null;
}

async function readAgentRun(runId: string) {
  const [row] = await db.select({
    status: agentRuns.status,
    threadId: agentRuns.threadId,
    progressPhase: agentRuns.progressPhase,
    progressLabel: agentRuns.progressLabel,
    queuedAt: agentRuns.queuedAt,
    startedAt: agentRuns.startedAt,
    progressAt: agentRuns.progressAt,
    lastError: agentRuns.lastError,
  }).from(agentRuns).where(eq(agentRuns.id, runId)).limit(1);
  return row;
}

function agentRunState(
  row: NonNullable<Awaited<ReturnType<typeof readAgentRun>>>,
): NonNullable<PlaybookStepActivity['agentRun']> {
  return {
    status: row.status,
    phase: row.progressPhase ?? null,
    label: row.progressLabel ?? null,
    queuedAt: row.queuedAt ?? null,
    startedAt: row.startedAt ?? null,
    progressAt: row.progressAt ?? null,
    lastError: row.lastError ?? null,
  };
}

export async function getPlaybookStepActivity(input: {
  project: string;
  runId: string;
  stepRunId: string;
  viewerUserId: string;
}): Promise<PlaybookStepActivity | null> {
  const run = await getRun(input.project, input.runId);
  const step = run?.steps.find((candidate) => candidate.id === input.stepRunId);
  if (!run || !step) return null;

  const activity: PlaybookStepActivity = {
    stepRunId: step.id,
    status: step.status,
    agentRun: null,
    entries: [],
  };
  if (step.stepType === 'cloud-agent' && step.agentRunId) {
    // The log itself comes from the agent service as a stream. Only the saved status is read here.
    const cloudRun = await readAgentRun(step.agentRunId);
    if (cloudRun) activity.agentRun = agentRunState(cloudRun);
    return activity;
  }
  if (step.stepType !== 'cursor-agent' && step.stepType !== 'interactive-agent') return activity;

  // An interactive Agent task keeps one thread across turns and clears agentRunId between them,
  // so its chat and its log come from the thread and from every turn that ran on it.
  const draft = isInteractiveTaskDraft(step.outputInline) ? step.outputInline : null;
  const chatThreadId = draft?.threadId ?? finishedChatThreadId(step);
  if (chatThreadId) activity.threadId = chatThreadId;
  if (draft) {
    const [settings, names] = await Promise.all([
      interactiveChatSettings({
        project: input.project,
        stepInput: step.inputInline,
        assigneeUserId: draft.assigneeUserId,
        viewerUserId: input.viewerUserId,
      }),
      getDisplayNamesByIds([draft.assigneeUserId]),
    ]);
    activity.chat = { ...settings, assigneeName: names.get(draft.assigneeUserId) ?? null };
  }
  const chatThread = chatThreadId ? await getThread(chatThreadId) : null;
  if (chatThreadId) {
    activity.conversation = threadConversation(chatThread?.messages ?? [], {
      hideProposalJson: hidesProposalJson(step.outputInline?.kind ?? step.inputInline?.proposalKind),
    });
  }
  const turnRunIds = chatThreadId ? await turnRunIdsOnThread(chatThreadId) : [];
  if (!step.agentRunId) {
    if (chatThread) {
      activity.entries = mergeActivityEntries(
        threadActivityEntries(chatThread.messages),
        (await Promise.all(turnRunIds.map(runEventEntries))).flat(),
      );
    }
    return activity;
  }
  if (!turnRunIds.includes(step.agentRunId)) turnRunIds.push(step.agentRunId);

  const agentRun = await readAgentRun(step.agentRunId);
  if (!agentRun) return activity;
  if (!activity.threadId && agentRun.threadId) {
    activity.threadId = agentRun.threadId;
  }

  activity.agentRun = agentRunState(agentRun);
  const thread = chatThread && agentRun.threadId === chatThreadId
    ? chatThread
    : await getThread(agentRun.threadId);
  const fromThread = threadActivityEntries(thread?.messages ?? []);
  // A V2 worker records its detailed progress in agent_run_events while the thread
  // may contain only the prompt. Returning both prevents that prompt from hiding
  // the live tool, thinking, and response log.
  const fromRuns = (await Promise.all(
    (turnRunIds.length > 0 ? turnRunIds : [step.agentRunId]).map(runEventEntries),
  )).flat();
  activity.entries = mergeActivityEntries(fromThread, fromRuns);
  if (agentRun.lastError) {
    activity.entries.push({
      id: `${step.agentRunId}-error`,
      kind: 'error',
      title: 'Agent run error',
      detail: clip(agentRun.lastError),
      at: agentRun.progressAt ?? step.updatedAt,
    });
  }
  return activity;
}
