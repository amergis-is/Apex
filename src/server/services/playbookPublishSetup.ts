/**
 * What the project must complete before a graph can be published. This is not a fault in the graph,
 * so the canvas lists it as setup and not as a problem with a step.
 */
import type { PlaybookGraph, PlaybookGraphNode, PlaybookSetupGap } from '../../shared/types/playbook';
import { configHasBindings, resolvePlaybookBindings } from './playbookBindingResolver';
import { cloudAgentPlaybookSetupGap } from './cloudAgentDeliverySettings';

export class PlaybookPublishSetupError extends Error {
  readonly nodeId: string;

  constructor(readonly gaps: readonly PlaybookSetupGap[]) {
    super(`Complete the project setup before you publish. ${gaps.map((gap) => `${gap.stepTitle}: ${gap.message}`).join(' ')}`);
    this.name = 'PlaybookPublishSetupError';
    this.nodeId = gaps[0].stepId;
  }
}

/**
 * The interview steps whose profile this project does not offer. A profile that comes from the run
 * input is known only when the step runs, so it is checked here only against a sample input.
 */
export async function findMissingInterviewProfiles(
  project: string,
  graph: PlaybookGraph,
  sampleRunInput?: Record<string, unknown>,
): Promise<Array<{ node: PlaybookGraphNode; profileKey: string }>> {
  const nodes = graph.nodes.filter((node) => node.stepType === 'interview');
  if (nodes.length === 0) return [];

  const { resolveSkillConfig } = await import('./projectSettingsService');
  const options = (await resolveSkillConfig({ project }))?.interviewSkillOptions ?? [];
  const missing: Array<{ node: PlaybookGraphNode; profileKey: string }> = [];
  for (const node of nodes) {
    const raw = typeof node.config?.profileKey === 'string' ? node.config.profileKey.trim() : '';
    const bound = configHasBindings(raw);
    if (bound && !sampleRunInput) continue;
    const resolved: unknown = bound ? resolvePlaybookBindings<unknown>(raw, { input: sampleRunInput ?? {}, steps: {} }) : raw;
    const key = typeof resolved === 'string' ? resolved.trim() : '';
    if (key && options.some((option) => option.key?.trim() === key && option.enabled !== false)) continue;
    missing.push({ node, profileKey: key || raw || '(blank)' });
  }
  return missing;
}

export async function findPublishSetupGaps(
  project: string,
  graph: PlaybookGraph,
  sampleRunInput?: Record<string, unknown>,
): Promise<PlaybookSetupGap[]> {
  const cloudNodes = graph.nodes.filter((node) => node.stepType === 'cloud-agent');
  const gaps: PlaybookSetupGap[] = (await findMissingInterviewProfiles(project, graph, sampleRunInput)).map(
    ({ node, profileKey }) => ({
      stepId: node.id,
      stepTitle: node.title?.trim() || node.id,
      message: `Add and enable the interview profile "${profileKey}" in Project Settings.`,
    }),
  );
  for (const source of [undefined, 'github-issue'] as const) {
    const nodes = cloudNodes.filter((candidate) => candidate.config?.source === source);
    const message = nodes.length > 0 ? await cloudAgentPlaybookSetupGap(project, source) : null;
    if (!message) continue;
    gaps.push(...nodes.map((node) => ({ stepId: node.id, stepTitle: node.title?.trim() || node.id, message })));
  }
  return gaps;
}
