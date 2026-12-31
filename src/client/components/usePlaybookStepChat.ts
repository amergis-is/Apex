/**
 * The state behind an interactive Agent task's chat: the live harness session, the conversation the
 * activity endpoint returns, and the step's own draft.
 *
 * Turns go through the Playbook endpoint, not the harness send command. That endpoint applies the
 * step's Skill and policy and records the turn on the step.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ChatAttachment } from '../../shared/types/chat';
import type {
  PlaybookStepActivity,
  PlaybookStepChatMessage,
  PlaybookStepChatSettings,
  PlaybookStepRun,
} from '../../shared/types/playbook';
import {
  hidesProposalJson,
  proposalDisplayText,
  streamingProposalText,
} from '../../shared/utils/playbookProposalText';
import { stripRunContextBlock, stripStreamingRunContextBlock } from '../../shared/utils/playbookRunContextBlock';
import type { HarnessTranscriptItem } from '../chatHarness/types';
import { useAgentChatSession, type AgentChatSession } from '../hooks/useAgentChatSession';
import { useInteractiveAgentTurn, useRefreshPlaybookStep } from '../hooks/usePlaybookRuns';

export interface PlaybookStepChatDraft {
  threadId: string | null;
  turnCount: number;
  /** True when a later approval step reviews the result, so this chat has no Approve button. */
  handoff: boolean;
  proposalText: string;
  proposalReport: string;
  /** The report of the draft before this one. Empty for a first draft. */
  previousReport: string;
  proposalOk: boolean;
  proposalReason: string;
  lastTurnError: string;
}

export interface PlaybookStepTurn {
  message: string;
  attachments?: ChatAttachment[];
  model?: string;
}

export interface PlaybookStepChatState {
  draft: PlaybookStepChatDraft;
  /** Undefined while the activity loads, or when the server does not send it. */
  settings: PlaybookStepChatSettings | undefined;
  canWrite: boolean;
  /** The session as the harness panel should see it, with the step's own run counted as running. */
  session: Partial<AgentChatSession>;
  /** True only when the harness has a live run that can take a follow-up. */
  canSteer: boolean;
  items: HarnessTranscriptItem[];
  /** The agent has work in progress. False as soon as its reply is complete on screen. */
  working: boolean;
  /** The turn is still open on the server, so a new message has to wait. */
  busy: boolean;
  /** What the agent writes for Apex under the streamed text, for example a specification file. */
  streamingStatus: string | null;
  hasAgentMessage: boolean;
  /** The message to send again after a failed turn, or null when it cannot be repeated as it was. */
  retryMessage: string | null;
  turnError: string | null;
  sendTurn: (turn: PlaybookStepTurn, callbacks: { onSuccess?: () => void; onError: () => void }) => void;
}

interface PendingTurn {
  message: string;
  attachments: ChatAttachment[] | undefined;
  /** Ids on screen when the turn was sent. A user message outside this set is the saved copy. */
  knownIds: ReadonlySet<string>;
  at: string;
}

const TURN_RECORDED_DELAY_MS = 1_500;

function textField(source: Record<string, unknown> | null | undefined, key: string): string {
  const value = source?.[key];
  return typeof value === 'string' ? value : '';
}

export function readChatDraft(step: PlaybookStepRun): PlaybookStepChatDraft {
  const output = step.outputInline;
  return {
    threadId: textField(output, 'threadId') || null,
    turnCount: typeof output?.turnCount === 'number' ? output.turnCount : 0,
    handoff: Boolean(output?.handoffToGate),
    proposalText: textField(output, 'proposalText'),
    proposalReport: textField(output, 'proposalReportMd'),
    previousReport: textField(output, 'previousReportMd'),
    proposalOk: output?.proposalOk === true,
    proposalReason: textField(output, 'proposalReason'),
    lastTurnError: textField(output, 'lastTurnError'),
  };
}

/** True when the replies of this step end with a json block that Apex shows as a document. */
function hidesStepJson(step: PlaybookStepRun): boolean {
  return hidesProposalJson(step.outputInline?.kind ?? step.inputInline?.proposalKind);
}

/** What the person and the agent said. Reasoning and tool rows show in the thought process. */
export function sessionTranscript(session: Partial<AgentChatSession>): HarnessTranscriptItem[] {
  return (session.visibleMessages ?? []).filter((message) =>
    (message.role === 'user' || message.role === 'agent') && !message.hidden && !message.toolName);
}

/**
 * Adds the person's saved messages that the live session does not have. The session streams the
 * agent's replies, but it has the person's messages only after it loads the thread again.
 */
function withSavedUserMessages(
  items: HarnessTranscriptItem[],
  conversation: readonly PlaybookStepChatMessage[],
): HarnessTranscriptItem[] {
  const savedIds = new Set(conversation.map((entry) => entry.id));
  const itemIds = new Set(items.map((item) => item.id));
  // A session copy that is not confirmed yet has its own id. Each one stands for one saved message.
  const unconfirmed = items
    .filter((item) => item.role === 'user' && !savedIds.has(item.id))
    .map((item) => item.text.trim());
  const merged = [...items];
  for (const entry of conversation) {
    if (entry.role !== 'user' || itemIds.has(entry.id)) continue;
    const copy = unconfirmed.indexOf(entry.text.trim());
    if (copy >= 0) {
      unconfirmed.splice(copy, 1);
      continue;
    }
    const sentAt = Date.parse(entry.at);
    const next = merged.findIndex((item) => Date.parse(item.ts) > sentAt);
    const message: HarnessTranscriptItem = { id: entry.id, role: 'user', text: entry.text, ts: entry.at };
    merged.splice(next < 0 ? merged.length : next, 0, message);
  }
  return merged;
}

/**
 * Adds the saved reply the live session missed. The session can hold only the person's message when
 * its stream ended before the reply arrived.
 */
function withSavedReply(
  items: HarnessTranscriptItem[],
  conversation: readonly PlaybookStepChatMessage[],
): HarnessTranscriptItem[] {
  const reply = conversation[conversation.length - 1];
  const last = items[items.length - 1];
  if (reply?.role !== 'agent' || last?.role !== 'user' || items.some((item) => item.id === reply.id)) return items;
  const question = [...conversation].reverse().find((entry) => entry.role === 'user');
  if (question && question.id !== last.id && question.text.trim() !== last.text.trim()) return items;
  return [...items, { id: reply.id, role: 'agent', text: reply.text, ts: reply.at }];
}

/**
 * The saved conversation of an interactive task. It comes from the session, with the person's
 * messages from the activity endpoint, or only from that endpoint while the session has no messages.
 */
export function savedConversation(
  step: PlaybookStepRun,
  session: Partial<AgentChatSession>,
  conversation: readonly PlaybookStepChatMessage[],
): HarnessTranscriptItem[] {
  const sessionItems = sessionTranscript(session);
  // The activity endpoint removes the approval marker and the outcome line from each reply. Use its
  // text when it is the start of the same message. A joined reply is longer, so it does not match.
  const cleanText = new Map(conversation.map((entry) => [entry.id, entry.text]));
  const hideJson = hidesStepJson(step);
  const merged: HarnessTranscriptItem[] = sessionItems.length > 0
    ? withSavedReply(withSavedUserMessages(sessionItems.map((raw) => {
      const item = raw.role === 'agent' ? { ...raw, text: stripRunContextBlock(raw.text) } : raw;
      const clean = cleanText.get(item.id);
      return clean && item.text.trim().startsWith(clean) ? { ...item, text: clean } : item;
    }), conversation), conversation)
    : conversation.map((entry) => ({
      id: entry.id,
      role: entry.role,
      text: entry.text,
      ts: entry.at,
    }));

  const saved = merged.map((item) => (item.role === 'agent'
    ? { ...item, text: proposalDisplayText(item.text, hideJson) }
    : item));

  // Apex sends the step prompt as the first message. The person did not write it, so it stays hidden.
  const prompt = textField(step.inputInline, 'prompt').trim();
  const first = saved[0];
  return prompt && first?.role === 'user' && first.text.trim() === prompt ? saved.slice(1) : saved;
}

export function usePlaybookStepChat({
  project,
  runId,
  step,
  chatting,
  activity,
}: {
  project: string;
  runId: string;
  step: PlaybookStepRun;
  chatting: boolean;
  activity: PlaybookStepActivity | undefined;
}): PlaybookStepChatState {
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const draft = useMemo(() => readChatDraft(step), [step]);
  const settings = chatting ? activity?.chat : undefined;
  const threadId = chatting ? draft.threadId ?? activity?.threadId ?? null : null;
  const live = useAgentChatSession(threadId, {
    harnessArea: 'playbook-step',
    locked: settings?.viewerCanSend === false,
  });
  const turn = useInteractiveAgentTurn(project, runId, step.id);

  const visible = chatting ? savedConversation(step, live, activity?.conversation ?? []) : [];
  const userMessages = visible.filter((item) => item.role === 'user');
  const lastUser = userMessages[userMessages.length - 1];
  const pendingSaved = pending !== null && userMessages.some((item) =>
    !pending.knownIds.has(item.id) && item.text.trim() === pending.message.trim());
  let items = visible;
  if (pending && !pendingSaved) {
    // The reply can arrive before the saved copy of the message, so the message goes above it.
    const reply = visible.findIndex((item) => item.role === 'agent' && !pending.knownIds.has(item.id));
    const position = reply < 0 ? visible.length : reply;
    items = [
      ...visible.slice(0, position),
      {
        id: 'pending-turn',
        role: 'user' as const,
        text: pending.message,
        ts: pending.at,
        pending: true,
        attachments: pending.attachments,
      },
      ...visible.slice(position),
    ];
  }

  // The live session knows that a turn ended before the step's next poll does.
  const refreshStep = useRefreshPlaybookStep(project, runId, step.id);
  const endedTurns = live.terminalRevision ?? 0;
  useEffect(() => {
    if (!chatting || endedTurns === 0) return undefined;
    refreshStep();
    // The server records the turn on the step just after the session ends, so ask once more.
    const again = setTimeout(refreshStep, TURN_RECORDED_DELAY_MS);
    return () => clearTimeout(again);
  }, [chatting, endedTurns, refreshStep]);

  const lastItem = items[items.length - 1];
  // The step has no open run and the server saved the reply, so the session only missed the end.
  const missedEnd = !step.agentRunId
    && lastItem?.role === 'agent'
    && !sessionTranscript(live).some((item) => item.id === lastItem.id)
    && (live.visibleMessages?.length ?? 0) > 0;
  const running = Boolean((live.isRunning && !missedEnd) || step.agentRunId);
  const busy = running || turn.isPending;
  // The run can end some seconds after the reply is on screen. The harness uses the same conditions.
  const replyIsComplete = lastItem?.role === 'agent' && !turn.isPending && (missedEnd || (
    !live.streamingText
    && !live.isSending
    && !live.isAwaitingAgentResponse
    && !live.isRetrying
    && !live.progressLabel
    && !live.progressPhase
    && !live.thinkingText
    && !live.activity?.length
    && !live.toolProgress?.length));
  const working = busy && !replyIsComplete;
  const streamedText = missedEnd ? '' : stripStreamingRunContextBlock(live.streamingText ?? '');
  const streaming = streamingProposalText(streamedText);
  const shownStream = hidesStepJson(step) ? streaming : { text: streamedText, writing: null };
  const canWrite = settings ? settings.viewerCanSend : live.canWrite ?? true;
  const activityLoaded = activity !== undefined;

  const session: Partial<AgentChatSession> = {
    ...live,
    canWrite,
    isRunning: running && !replyIsComplete,
    streamingText: shownStream.text,
    // With no text on screen yet, the working row says what the agent writes.
    ...(shownStream.writing && !shownStream.text ? { progressLabel: shownStream.writing, progressPhase: null } : {}),
    isSending: Boolean(live.isSending || turn.isPending),
    // The conversation above is a complete fallback, so a session that did not load is not an error.
    snapshotLoaded: activityLoaded || live.snapshotLoaded,
    snapshotError: activityLoaded ? null : live.snapshotError,
    retryableRunId: null,
    // The step decides if the last turn failed. The harness keeps an old failure, because these turns
    // do not use its send command. Its text is better, so it shows when the step has an error too.
    lastFailure: busy || !draft.lastTurnError
      ? null
      : live.lastFailure ?? { runId: null, reason: draft.lastTurnError, failedAt: step.updatedAt },
    // A harness retry would start a run the step does not track. The chat sends the turn again.
    retryFailedRun: undefined,
  };

  return {
    draft,
    settings,
    canWrite,
    session,
    canSteer: Boolean(live.isRunning) && live.canWrite !== false,
    items,
    working,
    busy,
    streamingStatus: shownStream.text ? shownStream.writing : null,
    hasAgentMessage: visible.some((item) => item.role === 'agent'),
    retryMessage: lastUser && !lastUser.attachments?.length ? lastUser.text : null,
    turnError: turn.isError ? turn.error.message : null,
    sendTurn: (input, callbacks) => {
      setPending({
        message: input.message,
        attachments: input.attachments,
        knownIds: new Set(visible.map((item) => item.id)),
        at: new Date().toISOString(),
      });
      turn.mutate(input, {
        onSuccess: () => callbacks.onSuccess?.(),
        onError: () => {
          setPending(null);
          callbacks.onError();
        },
      });
    },
  };
}
