/**
 * What each step type needs from project settings and feature flags before a run may start.
 *
 * Each adapter owns its own check, and the map below only names them. A step type that needs
 * nothing has no entry. The adapter still checks again when the step runs, because settings can
 * change while a run waits.
 */
import type { PlaybookGraph } from '../../../shared/types/playbook';
import { checkBuildSetup } from './buildAdapter';
import { checkCloudAgentSetup } from './cloudAgentAdapter';
import { checkInterviewSetup } from './interviewAdapter';

export interface PlaybookSetupCheckInput {
  project: string;
  userId: string;
  /** The published config. A `${...}` binding is not resolved yet. */
  config: Record<string, unknown>;
}

/** Returns what a person must correct, or null when the step can run. */
export type PlaybookSetupCheck = (input: PlaybookSetupCheckInput) => Promise<string | null>;

const SETUP_CHECKS: Readonly<Record<string, PlaybookSetupCheck>> = {
  build: checkBuildSetup,
  'cloud-agent': checkCloudAgentSetup,
  interview: checkInterviewSetup,
};

export interface PlaybookSetupGap {
  stepId: string;
  stepTitle: string;
  message: string;
}

export class PlaybookSetupRequiredError extends Error {
  constructor(readonly gaps: readonly PlaybookSetupGap[]) {
    super(`This Playbook cannot start yet. ${gaps.map((gap) => `${gap.stepTitle}: ${gap.message}`).join(' ')}`);
    this.name = 'PlaybookSetupRequiredError';
  }
}

export async function findPlaybookSetupGaps(input: {
  graph: PlaybookGraph;
  project: string;
  userId: string;
}): Promise<PlaybookSetupGap[]> {
  const gaps: PlaybookSetupGap[] = [];
  for (const node of input.graph.nodes) {
    const message = await SETUP_CHECKS[node.stepType]?.({
      project: input.project,
      userId: input.userId,
      config: node.config ?? {},
    });
    if (message) gaps.push({ stepId: node.id, stepTitle: node.title?.trim() || node.id, message });
  }
  return gaps;
}

export async function assertPlaybookSetup(input: Parameters<typeof findPlaybookSetupGaps>[0]): Promise<void> {
  const gaps = await findPlaybookSetupGaps(input);
  if (gaps.length > 0) throw new PlaybookSetupRequiredError(gaps);
}
