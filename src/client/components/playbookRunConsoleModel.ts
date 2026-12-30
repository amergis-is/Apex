/**
 * Which step the Run Console shows, and how a parked run is described. Kept apart from the page so
 * the focus rules can be tested without rendering anything.
 */
import type {
  PlaybookGraph,
  PlaybookGraphNode,
  PlaybookRunDetail,
  PlaybookRunStatus,
  PlaybookStepRun,
  PlaybookStepRunStatus,
  PlaybookSuspendReason,
} from '../../shared/types/playbook';
import { isInteractiveTaskDraft } from '../../shared/utils/playbookAgentTask';

/** Run states that can still change. */
export const LIVE_RUN_STATUSES: readonly PlaybookRunStatus[] = ['queued', 'running', 'suspended'];

const OPEN_STEP_STATUSES: readonly PlaybookStepRunStatus[] = ['pending', 'running', 'suspended'];

/** The two views of a run. Workspace is the default, so only the map is written to the URL. */
export const RUN_VIEWS = ['workspace', 'map'] as const;
export type PlaybookRunView = (typeof RUN_VIEWS)[number];

export function runViewFromParams(params: URLSearchParams): PlaybookRunView {
  return params.get('view') === 'map' ? 'map' : 'workspace';
}

/** The same query with only the view changed. */
export function paramsWithRunView(params: URLSearchParams, view: PlaybookRunView): URLSearchParams {
  const next = new URLSearchParams(params);
  if (view === 'map') next.set('view', 'map');
  else next.delete('view');
  return next;
}

export function runViewTabId(view: PlaybookRunView): string {
  return `playbook-run-view-tab-${view}`;
}

export function runViewPanelId(view: PlaybookRunView): string {
  return `playbook-run-view-panel-${view}`;
}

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

/** What a person has to do, for the step list and the map. */
const PERSON_WAIT_LABEL: Partial<Record<PlaybookSuspendReason, string>> = {
  approval_gate: 'Needs approval',
  interview: 'Needs answers',
};

/**
 * Person-wait copy for a parked interactive agent step. Mirrors `chatStatusLabel` in
 * `PlaybookLiveStepPanel` before its reply fallback: approvable proposal → approval, else reply.
 */
function interactiveAgentPersonWaitLabel(step: PlaybookStepRun): string {
  const output = step.outputInline;
  if (!isInteractiveTaskDraft(output)) return 'Needs a reply';
  const draft = output as Record<string, unknown>;
  const proposalText = typeof draft.proposalText === 'string' ? draft.proposalText : '';
  if (proposalText && draft.proposalOk === true && !draft.handoffToGate) return 'Needs approval';
  return 'Needs a reply';
}

/**
 * What a person has to do on this step, or null when nobody has to act. A chat step stays suspended
 * while the agent writes its reply, so an open agent run means the person is not the one to wait for.
 */
export function personWaitLabel(run: PlaybookRunDetail, step: PlaybookStepRun): string | null {
  const suspension = run.suspension;
  if (!suspension || step.status !== 'suspended' || suspension.stepId !== step.stepId) return null;
  if (suspension.reason === 'interactive_agent') {
    if (step.agentRunId) return null;
    return interactiveAgentPersonWaitLabel(step);
  }
  return PERSON_WAIT_LABEL[suspension.reason] ?? null;
}

const LOOP_PASS_RE = /^(.+)#(\d+)$/;

/** The graph node a step run belongs to. A later loop pass is stored as `nodeId#pass`. */
export function stepNodeId(stepId: string): string {
  return LOOP_PASS_RE.exec(stepId)?.[1] ?? stepId;
}

/** The newest run of a graph node, or null when the node has not run. */
export function latestStepForNode(
  steps: readonly PlaybookStepRun[],
  nodeId: string,
): PlaybookStepRun | null {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const { stepId } = steps[index];
    if (stepId === nodeId || stepNodeId(stepId) === nodeId) return steps[index];
  }
  return null;
}

export interface UpcomingSteps {
  /** Steps that are certain to come next, in order. */
  nodes: PlaybookGraphNode[];
  /** True when more steps follow but the run has to decide which. */
  undecided: boolean;
}

/** A branch picks an arm, and a loop picks how many passes, so nothing after one is certain. */
const DECIDING_STEP_TYPES: readonly string[] = ['branch', 'foreach', 'until', 'loop-end'];

/**
 * The steps that will run next for certain: the straight line ahead of the current step, up to and
 * including the first step that chooses between paths.
 */
export function upcomingSteps(run: PlaybookRunDetail, graph: PlaybookGraph): UpcomingSteps {
  const none: UpcomingSteps = { nodes: [], undecided: false };
  if (!LIVE_RUN_STATUSES.includes(run.status) || graph.nodes.length === 0) return none;
  // Parallel arms are open together, so there is no single step to continue from.
  if (run.steps.filter((step) => OPEN_STEP_STATUSES.includes(step.status)).length > 1) {
    return { nodes: [], undecided: true };
  }

  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const seen = new Set(run.steps.map((step) => stepNodeId(step.stepId)));
  const nodes: PlaybookGraphNode[] = [];

  const anchor = attentionStep(run) ?? run.steps[run.steps.length - 1] ?? null;
  let current: PlaybookGraphNode | undefined;
  if (anchor) {
    current = nodesById.get(stepNodeId(anchor.stepId));
  } else {
    const targets = new Set(graph.edges.map((edge) => edge.to));
    const starts = graph.nodes.filter((node) => !targets.has(node.id));
    if (starts.length !== 1) return none;
    current = starts[0];
    nodes.push(current);
    seen.add(current.id);
  }

  while (current) {
    const { id, stepType } = current;
    const outbound = graph.edges.filter((edge) => edge.from === id);
    if (outbound.length === 0) return { nodes, undecided: false };
    if (outbound.length > 1 || outbound[0].condition || DECIDING_STEP_TYPES.includes(stepType)) {
      return { nodes, undecided: true };
    }
    const next = nodesById.get(outbound[0].to);
    if (!next || seen.has(next.id)) return { nodes, undecided: false };
    nodes.push(next);
    seen.add(next.id);
    current = next;
  }
  return { nodes, undecided: false };
}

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
