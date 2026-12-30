/** The chat of an interactive Agent task, on the shared harness panel. */
import React, { useEffect, useRef, useState } from 'react';
import { useChatAttachments } from '../hooks/useChatAttachments';
import { CHAT_ATTACHMENT_ACCEPT } from '../../shared/utils/chatAttachmentFiles';
import { useHarnessModelPicker } from '../hooks/useHarnessModelPicker';
import { useInteractiveAgentDecision } from '../hooks/usePlaybookRuns';
import { AgentHarnessPanel } from './agentChat';
import chatStyles from './agentChat/agentChat.module.css';
import { PlaybookProposalCard } from './PlaybookProposalCard';
import type { PlaybookStepChatState } from './usePlaybookStepChat';
import styles from './PlaybookStepChat.module.css';

const ATTACHMENT_ONLY_MESSAGE = 'Please use the attached files as additional context.';
const MODEL_LOCKED_REASON = 'Set by the Playbook author';

interface PlaybookStepChatProps {
  project: string;
  runId: string;
  stepRunId: string;
  chat: PlaybookStepChatState;
  /** Unsent text by step run id. The page owns it, so the text survives a move to another step. */
  unsentText?: Map<string, string>;
}

/** Puts text back in the message box without dropping anything typed since. */
function restore(text: string, current: string): string {
  if (!text) return current;
  return current.trim() ? `${text}\n\n${current}` : text;
}

export const PlaybookStepChat: React.FC<PlaybookStepChatProps> = ({
  project,
  runId,
  stepRunId,
  chat,
  unsentText,
}) => {
  const [text, setText] = useState(() => unsentText?.get(stepRunId) ?? '');
  useEffect(() => {
    unsentText?.set(stepRunId, text);
  }, [unsentText, stepRunId, text]);
  const [steerNotice, setSteerNotice] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const decision = useInteractiveAgentDecision(project, runId, stepRunId);
  const { attachments, attachmentError, addFiles, removeAttachment, clearAttachments } = useChatAttachments();
  const { draft, settings, canWrite, working, busy, session } = chat;
  const modelPicker = useHarnessModelPicker(settings?.model);

  const attachable = Boolean(settings?.attachmentsSupported) && canWrite;
  const files = attachable ? attachments : [];
  const model = settings && !settings.modelLocked ? modelPicker.model : undefined;
  const assignee = settings?.assigneeName ?? 'the assignee';
  const asking = canWrite && draft.turnCount > 0 && !draft.proposalText && !draft.lastTurnError && !busy;
  // A decision sends the same text, so a message must wait for it.
  const blocked = busy || decision.isPending || !canWrite;

  const sendMessage = (message: string) => {
    if (blocked) {
      setText((current) => restore(message, current));
      return;
    }
    const outgoing = [...files];
    setSteerNotice(false);
    chat.sendTurn(
      {
        message: message || ATTACHMENT_ONLY_MESSAGE,
        ...(outgoing.length > 0 ? { attachments: outgoing } : {}),
        ...(model ? { model } : {}),
      },
      {
        onSuccess: () => {
          if (outgoing.length > 0) clearAttachments();
        },
        onError: () => setText((current) => restore(message, current)),
      },
    );
  };

  /** Sends text that did not come from the message box: a picked choice, or a failed turn again. */
  const sendAside = (message: string, keepOnError: boolean) => {
    if (blocked) {
      if (keepOnError) setText((current) => restore(message, current));
      return;
    }
    chat.sendTurn(
      { message, ...(model ? { model } : {}) },
      { onError: () => { if (keepOnError) setText((current) => restore(message, current)); } },
    );
  };

  // A follow-up needs a live run. Between the run's end and the step's update there is none, so the
  // text stays in the box.
  const steer = async (message: string) => {
    if (!chat.canSteer || !session.steer) {
      setSteerNotice(true);
      return false;
    }
    setSteerNotice(false);
    return session.steer(message);
  };

  const requestChanges = () => {
    const feedback = text;
    if (!feedback.trim() || blocked) return;
    const outgoing = [...files];
    decision.mutate(
      {
        decision: 'rejected',
        feedback,
        ...(outgoing.length > 0 ? { attachments: outgoing } : {}),
        ...(model ? { model } : {}),
      },
      {
        onSuccess: () => {
          setText((current) => (current === feedback ? '' : current));
          if (outgoing.length > 0) clearAttachments();
        },
      },
    );
  };

  const decisionError = decision.isError ? decision.error.message : null;
  const proposal = draft.proposalText ? (
    // data-testid-exempt — PlaybookProposalCard owns the playbook-interactive-proposal root id
    <PlaybookProposalCard
      draft={draft}
      canWrite={canWrite}
      working={busy}
      deciding={decision.isPending}
      feedback={text}
      onFeedbackChange={setText}
      error={decisionError}
      onApprove={() => decision.mutate({ decision: 'approved' })}
      onRequestChanges={requestChanges}
    />
  ) : draft.handoff && draft.proposalReason && draft.turnCount > 0 ? (
    <p className={styles.error} role="alert">{draft.proposalReason}</p>
  ) : decisionError ? (
    <p className={styles.error} role="alert">{decisionError}</p>
  ) : undefined;

  const readOnlyNotice = working
    ? `The agent is working. Only ${assignee} can reply in this chat.`
    : `This chat is waiting for ${assignee}. Only ${assignee} can reply.`;
  const idlePlaceholder = draft.proposalText
    ? 'Ask a question, or type what to change…'
    : 'Message the agent… (Enter to send)';
  const { retryMessage } = chat;

  return (
    <div className={styles.chat} {...{ 'data-testid': 'playbook-interactive-chat' }}>
      {/* data-testid-exempt — AgentHarnessPanel renders testIds.root="playbook-interactive-harness" */}
      <AgentHarnessPanel
        area="playbook-step"
        layout="centered"
        showMessageAttachments
        session={session}
        items={chat.items}
        locked={!canWrite}
        testIdPrefix="playbook-interactive"
        testIds={{
          root: 'playbook-interactive-harness',
          transcript: 'playbook-interactive-conversation',
          composerInput: 'playbook-interactive-message',
          composerSend: 'playbook-interactive-send',
          composerStop: 'playbook-interactive-stop',
          composerSteer: 'playbook-interactive-steer',
        }}
        messageClassName={chatStyles.replyActionsBelow}
        agentName="Agent"
        streamingStatus={chat.streamingStatus}
        emptyState="No messages yet. The agent starts from the step prompt."
        draft={text}
        onDraftChange={setText}
        onSend={sendMessage}
        onSteer={steer}
        onRetry={retryMessage ? () => sendAside(retryMessage, false) : undefined}
        onChoiceSelect={(answer) => sendAside(answer, true)}
        slots={{ proposal }}
        composer={{
          canSend: !blocked && (Boolean(text.trim()) || files.length > 0),
          allowEmptySend: attachable,
          rows: 2,
          // While the agent works, the composer shows its own follow-up placeholder.
          placeholder: !canWrite ? `Only ${assignee} can reply` : working ? undefined : idlePlaceholder,
          readOnlyNotice,
          ...(settings ? {
            ...modelPicker,
            ...(settings.modelLocked
              ? { model: settings.model, modelLockedReason: MODEL_LOCKED_REASON }
              : {}),
          } : {}),
          ...(attachable ? {
            attachments: files,
            attachmentError,
            onRemoveAttachment: removeAttachment,
            onAttachClick: () => fileInputRef.current?.click(),
            onPasteFiles: (pasted: File[]) => { void addFiles(pasted); },
            fileInput: (
              <input
                ref={fileInputRef}
                type="file"
                accept={CHAT_ATTACHMENT_ACCEPT}
                multiple
                hidden
                aria-label="Attach files"
                disabled={working}
                onChange={(event) => {
                  const input = event.currentTarget;
                  void addFiles(input.files).finally(() => { input.value = ''; });
                }}
                {...{ 'data-testid': 'playbook-interactive-file-input' }}
              />
            ),
          } : {}),
          before: chat.turnError ? (
            <p className={styles.error} role="alert" {...{ 'data-testid': 'playbook-interactive-send-error' }}>
              {chat.turnError}
            </p>
          ) : steerNotice && working ? (
            <p className={styles.hint} role="status">
              The agent cannot take a follow-up right now. Your text is still here. Send it again in a moment.
            </p>
          ) : undefined,
          after: busy && !working ? (
            <p className={styles.hint} role="status" {...{ 'data-testid': 'playbook-interactive-saving' }}>
              Apex is saving the reply. You can send your next message in a moment.
            </p>
          ) : asking ? (
            <p className={styles.hint} role="status" {...{ 'data-testid': 'playbook-interactive-asking' }}>
              {draft.handoff
                ? 'Reply to the agent. The next approval step reviews the finished proposal.'
                : 'Agent is asking. Approve shows here when the agent sends a result that is ready.'}
            </p>
          ) : undefined,
        }}
      />
    </div>
  );
};

export default PlaybookStepChat;
