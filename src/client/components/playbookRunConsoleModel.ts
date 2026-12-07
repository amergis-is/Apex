/**
 * Which step the Run Console shows, and how a parked run is described. Kept apart from the page so
 * the focus rules can be tested without rendering anything.
 */
import type {
  PlaybookRunDetail,
  PlaybookStepRun,
  PlaybookSuspendReason,
} from '../../shared/types/playbook';

/** Plain words for what a run is waiting on, for the banner above the workspace. */
export const WAITING_ON_LABEL: Record<PlaybookSuspendReason, string> = {
  approval_gate: 'an approval',
  interview: 'interview answers',
  interactive_agent: 'a reply in the agent chat',
  agent_run: 'an AI step',
  build: 'a build',
};

/**
 * The step that needs attention: the newest step that is running or parked, else the step the run
 * stopped on when that step can be retried, else null.
 */
export function attentionStep(run: PlaybookRunDetail): PlaybookStepRun | null {
  for (let index = run.steps.length - 1; index >= 0; index -= 1) {
    const step = run.steps[index];
    if (step.status === 'running' || step.status === 'suspended') return step;
  }
  return (
    run.steps.find(
      (step) => step.stepId === run.currentStepId && step.status === 'failed_retryable',
    ) ?? null
  );
}

/**
 * The step the workspace shows: the one the user picked, else the attention step, else the last
 * step. A pick sticks until the user picks another, so the view does not jump under them.
 */
export function focusedStep(
  run: PlaybookRunDetail,
  selectedStepRunId: string | null,
): PlaybookStepRun | null {
  const picked = run.steps.find((step) => step.id === selectedStepRunId);
  if (picked) return picked;
  return attentionStep(run) ?? run.steps[run.steps.length - 1] ?? null;
}
