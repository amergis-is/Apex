import React, { useEffect, useState } from 'react';
import type { AgentRunPhase } from '../../../shared/types/chat';
import type { AgentActivityItem } from '../../chatHarness/types';
import type { ToolProgress } from '../../hooks/useChatStream';
import { AgentActivityLog } from './AgentActivityLog';
import { AgentRunStatusText } from './AgentRunStatusText';
import styles from './agentChat.module.css';

export interface AgentLiveWorkBoxTestIds {
  root?: string;
  progress?: string;
  progressLabel?: string;
  busy?: string;
  thinking?: string;
  steps?: string;
  toolGroup?: string;
}

const LONG_WAIT_MS = 10_000;

/** Tells the user that a long wait is normal. Appears only after the first seconds. */
const LongWaitNote: React.FC<{ turnStartedAt: number }> = ({ turnStartedAt }) => {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(
      () => setVisible(true),
      Math.max(0, turnStartedAt + LONG_WAIT_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [turnStartedAt]);

  if (!visible) return null;
  return (
    <p className={styles.longWaitNote} {...{ 'data-testid': 'agent-long-wait-note' }}>
      Still working. Bigger questions can take a few minutes.
    </p>
  );
};

export interface AgentLiveWorkBoxProps {
  activity: ReadonlyArray<AgentActivityItem>;
  progressLabel?: string | null;
  progressPhase?: AgentRunPhase | null;
  toolProgress?: ToolProgress[];
  fallbackLabel?: string;
  turnStartedAt?: number | null;
  /** The agent's own last line about what it is doing. */
  narration?: string | null;
  /** Adds a "still working" line to a long turn. */
  showLongWaitNote?: boolean;
  testIdPrefix?: string;
  testIds?: AgentLiveWorkBoxTestIds;
  className?: string;
}

export const AgentLiveWorkBox: React.FC<AgentLiveWorkBoxProps> = ({
  activity,
  progressLabel = null,
  progressPhase = null,
  toolProgress = [],
  fallbackLabel = 'Working through your message',
  turnStartedAt = null,
  narration = null,
  showLongWaitNote = false,
  testIdPrefix,
  testIds,
  className,
}) => {
  const progressTestId = testIds?.progress
    ?? (testIdPrefix ? `${testIdPrefix}-agent-progress` : 'agent-progress');
  const busyTestId = testIds?.busy
    ?? (testIdPrefix ? `${testIdPrefix}-agent-busy` : 'agent-busy');
  const effectiveFallback = progressLabel || fallbackLabel;

  const logTestIds = {
    thinking: testIds?.thinking,
    steps: testIds?.steps,
    toolGroup: testIds?.toolGroup,
  };

  const progressBox = (
    <div
      className={`${styles.liveWorkBox} ${className ?? ''}`}
      aria-live={testIds?.root ? undefined : 'polite'}
      aria-busy={testIds?.root ? undefined : true}
      {...{ 'data-testid': progressTestId }}
    >
      <p
        className={styles.activityHeader}
        {...(testIds?.progressLabel ? { 'data-testid': testIds.progressLabel } : {})}
      >
        <span
          className={styles.activitySpinner}
          aria-hidden="true"
          {...{ 'data-testid': busyTestId }}
        />
        <AgentRunStatusText
          progressPhase={progressPhase}
          progressLabel={progressLabel}
          fallbackLabel={effectiveFallback}
          toolProgress={toolProgress}
          turnStartedAt={turnStartedAt}
        />
      </p>
      {narration ? (
        <p className={styles.narration} {...{ 'data-testid': 'agent-narration' }}>
          {narration}
        </p>
      ) : null}
      {activity.length > 0 ? (
        <AgentActivityLog
          items={activity}
          testIdPrefix={testIdPrefix}
          testIds={logTestIds}
        />
      ) : null}
      {showLongWaitNote && turnStartedAt !== null ? (
        <LongWaitNote key={turnStartedAt} turnStartedAt={turnStartedAt} />
      ) : null}
    </div>
  );

  if (testIds?.root) {
    return (
      <div
        aria-live="polite"
        aria-busy="true"
        {...{ 'data-testid': testIds.root }}
      >
        {progressBox}
      </div>
    );
  }

  return progressBox;
};
