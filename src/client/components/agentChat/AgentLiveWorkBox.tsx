import React from 'react';
import type { AgentRunPhase } from '../../../shared/types/chat';
import type { AgentActivityItem } from '../../chatHarness/types';
import type { ToolProgress } from '../../hooks/useChatStream';
import { ApexBotAvatar } from '../ApexBotAvatar';
import { AgentRunStatusText } from './AgentRunStatusText';
import { AgentThoughtProcess } from './AgentThoughtProcess';
import styles from './agentChat.module.css';

export interface AgentLiveWorkBoxTestIds {
  root?: string;
  progress?: string;
  progressLabel?: string;
  busy?: string;
  thinking?: string;
  steps?: string;
  toolGroup?: string;
  thoughtProcess?: string;
  thoughtProcessToggle?: string;
}

export interface AgentLiveWorkBoxProps {
  activity: ReadonlyArray<AgentActivityItem>;
  progressLabel?: string | null;
  progressPhase?: AgentRunPhase | null;
  toolProgress?: ToolProgress[];
  fallbackLabel?: string;
  turnStartedAt?: number | null;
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
    drawer: testIds?.thoughtProcess,
    toggle: testIds?.thoughtProcessToggle,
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
        <ApexBotAvatar testId={busyTestId} />
        <AgentRunStatusText
          progressPhase={progressPhase}
          progressLabel={progressLabel}
          fallbackLabel={effectiveFallback}
          toolProgress={toolProgress}
          turnStartedAt={turnStartedAt}
        />
      </p>
      {/* The status line says what the agent does now. The full work opens on request. */}
      <AgentThoughtProcess
        items={activity}
        testIdPrefix={testIdPrefix}
        testIds={logTestIds}
      />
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
