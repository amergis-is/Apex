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

const LOOP_PASS_RE = /^(.+)#(\d+)$/;

export interface TimelineSingleEntry {
  kind: 'single';
  step: PlaybookStepRun;
  index: number;
}

export interface TimelineLoopPass {
  passNumber: number;
  steps: Array<{ step: PlaybookStepRun; index: number }>;
}

export interface TimelineLoopGroupEntry {
  kind: 'loop-group';
  key: string;
  passes: TimelineLoopPass[];
}

export type TimelineEntry = TimelineSingleEntry | TimelineLoopGroupEntry;

/**
 * Groups consecutive loop-pass step runs (`stepId#k`) into a single collapsible/selectable loop
 * group so multi-iteration runs do not flood the Run Console timeline (Part 4, Items #1 & #3).
 */
export function groupTimelineSteps(steps: readonly PlaybookStepRun[]): TimelineEntry[] {
  const entries: TimelineEntry[] = [];
  let currentGroup: TimelineLoopGroupEntry | null = null;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    const match = LOOP_PASS_RE.exec(step.stepId);
    if (!match) {
      currentGroup = null;
      entries.push({ kind: 'single', step, index: i + 1 });
      continue;
    }

    const passNumber = Number(match[2]);
    if (!currentGroup) {
      currentGroup = { kind: 'loop-group', key: `loop-${step.id}`, passes: [] };
      entries.push(currentGroup);
    }
    let pass = currentGroup.passes.find((p) => p.passNumber === passNumber);
    if (!pass) {
      pass = { passNumber, steps: [] };
      currentGroup.passes.push(pass);
    }
    pass.steps.push({ step, index: i + 1 });
  }

  return entries;
}
