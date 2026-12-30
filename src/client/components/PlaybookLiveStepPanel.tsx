/**
 * The step workspace of a Playbook run. It shows what a person came to do: talk to the agent, decide
 * an approval, or see what the step did. The log, the inputs and the raw output open from Details.
 */
import React, { useCallback, useId, useRef, useState } from 'react';
import type {
  PlaybookStepRun,
  PlaybookSuspensionDetail,
} from '../../shared/types/playbook';
import { isInteractiveTaskDraft } from '../../shared/utils/playbookAgentTask';
import { usePlaybookStepActivity } from '../hooks/usePlaybookRuns';
import { PlaybookAgentRunView } from './PlaybookAgentRunView';
import { PlaybookApprovalReview, type PlaybookReportStatus } from './PlaybookApprovalReview';
import { PlaybookStepChat } from './PlaybookStepChat';
import { LIVE_STATUSES, StepLog, duration, useNow } from './PlaybookStepDetailDrawer';
import { PlaybookStepDetailsPanel } from './PlaybookStepDetailsPanel';
import { PlaybookStepHeader } from './PlaybookStepHeader';
import { PlaybookStepLinks, PlaybookStepSummary } from './PlaybookStepSummary';
import { stepStatusLabel, suspendReasonLabel } from './playbookStatusFormat';
import { stepMeta } from './playbookStepCatalog';
import { usePlaybookStepChat, type PlaybookStepChatState } from './usePlaybookStepChat';
import styles from './PlaybookLiveStepPanel.module.css';

interface PlaybookLiveStepPanelProps {
  project: string;
  runId: string;
  step: PlaybookStepRun;
  suspension?: PlaybookSuspensionDetail | null;
  /** The agent report this approval is about, when an earlier step saved one. */
  report?: string | null;
  /** Pending while the graph is still loading. Unavailable when the graph failed to load. */
  reportStatus?: PlaybookReportStatus;
  /** Raw node config from the version graph, used to display `${...}` bindings next to resolved inputs. */
  stepConfig?: Record<string, unknown> | null;
  /** Unsent chat text by step run id, kept by a page that shows one step at a time. */
  unsentText?: Map<string, string>;
  /** Not used. The panel always fills its parent. Callers may still pass these four. */
  expanded?: boolean;
  inline?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onClose?: () => void;
  'data-testid'?: string;
}

function chatStatusLabel(chat: PlaybookStepChatState): string {
  const { draft, settings } = chat;
  if (chat.working) return 'Agent is working';
  if (draft.turnCount === 0 && !draft.lastTurnError && !chat.hasAgentMessage) return 'Starting the agent';
  if (!chat.canWrite) return `Waiting for ${settings?.assigneeName ?? 'the assignee'}`;
  if (draft.proposalText && draft.proposalOk && !draft.handoff) return 'Waiting for your approval';
  return 'Waiting for your reply';
}

export const PlaybookLiveStepPanel: React.FC<PlaybookLiveStepPanelProps> = ({
  project,
  runId,
  step,
  suspension,
  report = null,
  reportStatus = 'ready',
  stepConfig = null,
  unsentText,
  'data-testid': testId = 'playbook-live-step-panel',
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsButtonRef = useRef<HTMLButtonElement>(null);
  const detailsId = useId();
  const live = LIVE_STATUSES.includes(step.status);
  const now = useNow(live);
  const meta = stepMeta(step.stepType);

  const isAgent = step.stepType === 'cursor-agent' || step.stepType === 'interactive-agent';
  const isCloudAgent = step.stepType === 'cloud-agent';
  // Older step rows may still use the autonomous type for an interactive chat.
  const hasChatDraft = isAgent && isInteractiveTaskDraft(step.outputInline);
  const chatting = hasChatDraft && step.status === 'suspended';
  const parkedHere = suspension?.stepId === step.stepId ? suspension : null;
  const deciding = step.stepType === 'approval-gate'
    && step.status === 'suspended'
    && parkedHere?.reason === 'approval_gate';

  const activity = usePlaybookStepActivity(project, runId, isAgent ? step.id : null, live);
  const chat = usePlaybookStepChat({ project, runId, step, chatting, activity: activity.data });
  const agentThreadId = isAgent && !chatting ? activity.data?.threadId ?? null : null;

  const working = chatting
    ? chat.working
    : live && step.status !== 'pending' && (isAgent || isCloudAgent);
  const statusLabel = chatting
    ? chatStatusLabel(chat)
    : deciding
      ? 'Waiting for a decision'
      : working
        ? 'Agent is working'
        : step.status === 'suspended' && parkedHere
          ? suspendReasonLabel(parkedHere.reason)
          : stepStatusLabel(step.status);

  const closeDetails = useCallback(() => {
    setDetailsOpen(false);
    detailsButtonRef.current?.focus();
  }, []);

  return (
    <section
      className={styles.panel}
      data-status={step.status}
      aria-label={`${step.title ?? meta.title} ${step.stepId}`}
      {...{ 'data-testid': testId }}
    >
      <PlaybookStepHeader
        step={step}
        statusLabel={statusLabel}
        working={working}
        elapsed={duration(step.startedAt, step.completedAt, now)}
        detailsId={detailsId}
        detailsOpen={detailsOpen}
        detailsButtonRef={detailsButtonRef}
        onToggleDetails={() => setDetailsOpen((open) => !open)}
      />
      <div className={styles.content}>
        <div className={styles.main}>
          {chatting ? (
            <PlaybookStepChat
              project={project}
              runId={runId}
              stepRunId={step.id}
              chat={chat}
              unsentText={unsentText}
            />
          ) : deciding ? (
            <PlaybookApprovalReview
              project={project}
              runId={runId}
              step={step}
              report={report}
              reportStatus={reportStatus}
            />
          ) : agentThreadId ? (
            <PlaybookAgentRunView
              project={project}
              runId={runId}
              threadId={agentThreadId}
              step={step}
              interactive={hasChatDraft
                || step.stepType === 'interactive-agent'
                || Boolean(activity.data?.conversation?.length)}
              activity={activity.data}
            />
          ) : isCloudAgent && step.agentRunId ? (
            <div className={styles.log}>
              <PlaybookStepLinks output={step.outputInline} />
              <StepLog project={project} runId={runId} step={step} suspension={suspension} repliesFirst />
            </div>
          ) : (
            <PlaybookStepSummary step={step} suspension={suspension} report={report} />
          )}
        </div>
        {detailsOpen ? (
          // data-testid-exempt — PlaybookStepDetailsPanel owns the playbook-step-details root id
          <PlaybookStepDetailsPanel
            id={detailsId}
            project={project}
            runId={runId}
            step={step}
            suspension={suspension}
            stepConfig={stepConfig}
            initialTab={isCloudAgent && step.agentRunId ? 'inputs' : 'log'}
            onClose={closeDetails}
          />
        ) : null}
      </div>
    </section>
  );
};

export default PlaybookLiveStepPanel;
