/**
 * Step-config validation for autonomous (`cursor-agent`) and interactive (`interactive-agent`)
 * Playbook steps.
 *
 * Skill-type and skill-contract frontmatter are retired: the graph node's `stepType` alone decides
 * whether a step runs autonomously or opens an interactive chat with an assignee.
 */
import type { PlaybookGraph } from '../../shared/types/playbook';
import type { AgentTaskMode } from '../../shared/utils/playbookAgentTask';
import { PlaybookGraphNodeRuleError } from './playbookGuardService';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const AUTONOMOUS_MAX_DEADLINE_MS = HOUR_MS;
const INTERACTIVE_MIN_DEADLINE_MS = HOUR_MS;
const INTERACTIVE_MAX_DEADLINE_MS = 14 * DAY_MS;

/** @deprecated Skill-type frontmatter is retired; the node's stepType decides mode. */
export function agentTaskModeOfSkill(_skillContent: string): AgentTaskMode {
  return 'autonomous';
}

/** @deprecated Skill-contract output-kind frontmatter is retired. */
export function agentTaskOutputKind(_skillContent: string): string | null {
  return null;
}

/** Throws when an agent node's config does not fit its step type. */
export function assertAgentTaskConfigForMode(
  nodeId: string,
  config: Record<string, unknown> | undefined,
  mode: AgentTaskMode,
): void {
  const deadline = config?.deadlineMs;
  if (mode === 'interactive') {
    const hasAssignee = [config?.assigneeUserId, config?.assigneeEmail]
      .some((value) => typeof value === 'string' && value.trim().length > 0);
    if (!hasAssignee) {
      throw new PlaybookGraphNodeRuleError(
        nodeId,
        `Interactive agent "${nodeId}" needs an assignee to chat with the agent and approve its result.`,
      );
    }
    if (
      typeof deadline === 'number'
      && (deadline < INTERACTIVE_MIN_DEADLINE_MS || deadline > INTERACTIVE_MAX_DEADLINE_MS)
    ) {
      throw new PlaybookGraphNodeRuleError(
        nodeId,
        `Interactive agent "${nodeId}" deadline must be from 1 hour through 14 days.`,
      );
    }
    return;
  }
  if (typeof deadline === 'number' && deadline > AUTONOMOUS_MAX_DEADLINE_MS) {
    throw new PlaybookGraphNodeRuleError(
      nodeId,
      `Agent task "${nodeId}" runs on its own, so its deadline cannot exceed 60 minutes. ` +
        'Use an Interactive agent step for a longer wait, or shorten the deadline.',
    );
  }
}

/** Publish check: every `cursor-agent` and `interactive-agent` node's config fits its step type. */
export function assertAgentTasksFitTheirSkills(
  graph: PlaybookGraph,
  _modes?: ReadonlyArray<{ nodeId: string; mode: AgentTaskMode }>,
): void {
  for (const node of graph.nodes) {
    if (node.stepType === 'interactive-agent') {
      assertAgentTaskConfigForMode(node.id, node.config, 'interactive');
    } else if (node.stepType === 'cursor-agent') {
      assertAgentTaskConfigForMode(node.id, node.config, 'autonomous');
    }
  }
}
