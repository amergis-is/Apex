/** A read-only view of an Agent task that runs on its own: its work as it happens, then its reply. */
import React from 'react';
import type { PlaybookStepActivity, PlaybookStepRun } from '../../shared/types/playbook';
import type { AgentActivityItem } from '../chatHarness';
import type { HarnessTranscriptItem } from '../chatHarness/types';
import { useAgentChatSession } from '../hooks/useAgentChatSession';
import { usePlaybookStepOutput } from '../hooks/usePlaybookRuns';
import { AgentHarnessPanel } from './agentChat';
import chatStyles from './agentChat/agentChat.module.css';
import { LIVE_STATUSES, stepFailureReason, stepOutputText } from './PlaybookStepDetailDrawer';
import { PlaybookResultCard } from './PlaybookResultCard';
import { PlaybookStepFailure } from './PlaybookStepSummary';
import { savedConversation, sessionTranscript } from './usePlaybookStepChat';
import styles from './PlaybookAgentRunView.module.css';

interface PlaybookAgentRunViewProps {
  project: string;
  runId: string;
  threadId: string;
  step: PlaybookStepRun;
  /** True when a person chatted with the agent in this step, and the chat has ended. */
  interactive: boolean;
  activity: PlaybookStepActivity | undefined;
}

/** Tool calls and reasoning the step recorded, for a run whose live session has none. */
function recordedWork(activity: PlaybookStepActivity | undefined): AgentActivityItem[] {
  return (activity?.entries ?? []).flatMap((entry): AgentActivityItem[] => {
    if (entry.kind === 'thinking') return [{ id: entry.id, kind: 'thinking', text: entry.detail ?? entry.title }];
    if (entry.kind !== 'tool') return [];
    return [{
      id: entry.id,
      kind: 'tool',
      toolName: entry.title,
      status: 'completed',
      ...(entry.detail ? { target: entry.detail } : {}),
    }];
  });
}

/** The reply to show when the thread holds only the prompt. */
function recordedReply(step: PlaybookStepRun, activity: PlaybookStepActivity | undefined): HarnessTranscriptItem[] {
  const output = stepOutputText(step.outputInline);
  if (output) {
    return [{ id: `${step.id}-output`, role: 'agent', text: output, ts: step.completedAt ?? step.updatedAt }];
  }
  return (activity?.entries ?? []).flatMap((entry): HarnessTranscriptItem[] =>
    entry.kind === 'message' && entry.detail
      ? [{ id: entry.id, role: 'agent', text: entry.detail, ts: entry.at }]
      : []);
}

export const PlaybookAgentRunView: React.FC<PlaybookAgentRunViewProps> = ({ project, runId, threadId, step, interactive, activity }) => {
  const session = useAgentChatSession(threadId, { harnessArea: 'playbook-step', locked: true });
  const live = LIVE_STATUSES.includes(step.status);
  const running = live || session.isRunning;
  const work = session.activity.length > 0 ? session.activity : recordedWork(activity);

  // A finished chat keeps what the person wrote. A run with no person in it opens with the step's
  // prompt, which is in Details under Inputs.
  const messages = interactive
    ? savedConversation(step, session, activity?.conversation ?? [])
    : sessionTranscript(session);
  const conversation = !interactive && messages[0]?.role === 'user' ? messages.slice(1) : messages;
  // The harness shows the live reply itself. The recorded copy of the same text would repeat it.
  const replyIsShown = conversation.some((item) => item.role === 'agent')
    || Boolean(running && session.streamingText);
  let items = replyIsShown
    ? conversation
    : [...conversation, ...recordedReply(step, activity)];
  // A finished run keeps its work above the last reply. A live run shows it in the live-work box.
  const last = items[items.length - 1];
  if (!running && work.length > 0 && last?.role === 'agent' && !last.activity?.length) {
    items = [...items.slice(0, -1), { ...last, activity: work }];
  }

  const failed = Boolean(stepFailureReason(step));

  // The result stays with the chat that led to it. A large one is fetched, because its row keeps
  // only a summary. A result the chat already shows would repeat it.
  const finishedChat = interactive && step.status === 'completed';
  const inlineResult = finishedChat ? stepOutputText(step.outputInline) : null;
  const spilled = finishedChat && !inlineResult && step.outputInline?.spilled === true;
  const savedOutput = usePlaybookStepOutput(project, runId, step.id, spilled);
  const result = inlineResult ?? (spilled ? stepOutputText(savedOutput.data) : null);
  const resultInChat = Boolean(result) && items.some((item) =>
    item.role === 'agent' && item.text.trim() === result?.trim());
  return (
    <div className={styles.view}>
      {failed ? <div className={styles.failure}><PlaybookStepFailure step={step} /></div> : null}
      {/* data-testid-exempt — AgentHarnessPanel renders testIds.root="playbook-cursor-agent-harness" */}
      <AgentHarnessPanel
        area="playbook-step"
        layout="centered"
        locked
        session={{
          ...session,
          isRunning: running,
          activity: running ? work : [],
          snapshotLoaded: activity !== undefined || session.snapshotLoaded,
          snapshotError: activity !== undefined ? null : session.snapshotError,
          // The step's own failure is above. A second alert would repeat it.
          ...(failed ? { lastFailure: null, retryableRunId: null } : {}),
        }}
        items={items}
        testIdPrefix="playbook-cursor-agent"
        testIds={{ root: 'playbook-cursor-agent-harness' }}
        messageClassName={interactive
          ? chatStyles.replyActionsBelow
          : `${chatStyles.assistantReply} ${chatStyles.replyActionsBelow}`}
        agentName={interactive ? 'Agent' : undefined}
        slots={result && !resultInChat ? {
          // data-testid-exempt — PlaybookResultCard owns the playbook-step-result root id
          proposal: <PlaybookResultCard title="Result of this step" report={result} />,
        } : undefined}
        fallbackProgressLabel="Agent is working"
        emptyState={failed ? undefined : 'The agent did not write a reply. Open Details to see its log.'}
        composer={{ hideComposer: true }}
      />
    </div>
  );
};

export default PlaybookAgentRunView;
