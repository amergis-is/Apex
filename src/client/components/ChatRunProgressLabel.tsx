import React, { useEffect, useState } from 'react';
import type { AgentRunPhase } from '../../shared/types/chat';
import { friendlyChatProgressLabel, friendlyToolActivityLabel } from '../../shared/utils/chatProgressCopy';
import { activityStatusLine } from '../../shared/utils/agentActivity';
import { cleanTargetLabel } from './agentChat/AgentToolGroup';
import type { ToolProgress } from '../hooks/useChatStream';
import { useSteadyText } from '../hooks/useSteadyText';

const SHOW_ELAPSED_AFTER_SECONDS = 3;

function toolTarget(args: unknown): string | null {
  const summary = args as { target?: unknown; args?: { target?: unknown } } | null | undefined;
  const target = summary?.target ?? summary?.args?.target;
  return typeof target === 'string' ? cleanTargetLabel(target) : null;
}

export interface ChatRunProgressLabelProps {
  /** Label shown when no tool is running (and always while queued or dispatched). */
  fallbackLabel: string;
  progressPhase: AgentRunPhase | null;
  toolProgress: ToolProgress[];
  /** Optional turn start timestamp (ms) so elapsed time survives temporary unmounts. */
  turnStartedAt?: number | null;
}

/**
 * Progress line under a chat spinner: the current step, time since the agent
 * started working, and how many steps it has taken. Queued and dispatched keep
 * their single-word status, and their wait is not counted.
 */
export const ChatRunProgressLabel: React.FC<ChatRunProgressLabelProps> = ({
  fallbackLabel,
  progressPhase,
  toolProgress,
  turnStartedAt = null,
}) => {
  const waiting = progressPhase === 'queued' || progressPhase === 'dispatched';
  const [startedAt, setStartedAt] = useState(() => turnStartedAt ?? Date.now());
  const [now, setNow] = useState(() => Date.now());
  const [wasWaiting, setWasWaiting] = useState(waiting);

  if (wasWaiting !== waiting) {
    setWasWaiting(waiting);
    if (!waiting) setStartedAt(now);
  }

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const running = [...toolProgress].reverse().find((tool) => tool.status === 'running');
  const activeToolLabel = running
    ? activityStatusLine(friendlyToolActivityLabel(running.toolName, running.args), toolTarget(running.args))
    : null;

  const currentLabel = activeToolLabel ?? friendlyChatProgressLabel(fallbackLabel, progressPhase);
  const label = useSteadyText(waiting ? null : currentLabel) ?? currentLabel;

  if (waiting) {
    return <>{friendlyChatProgressLabel(fallbackLabel, progressPhase)}</>;
  }

  const parts = [label];
  const seconds = Math.floor((now - startedAt) / 1_000);
  if (seconds >= SHOW_ELAPSED_AFTER_SECONDS) parts.push(`${seconds}s`);
  if (toolProgress.length > 0) {
    parts.push(`${toolProgress.length} ${toolProgress.length === 1 ? 'step' : 'steps'}`);
  }
  return <>{parts.join(' · ')}</>;
};
