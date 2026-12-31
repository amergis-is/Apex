/**
 * Step-config validation for autonomous (`cursor-agent`) and interactive (`interactive-agent`)
 * Playbook steps.
 *
 * Skill-type and skill-contract frontmatter are retired: the graph node's `stepType` alone decides
 * whether a step runs autonomously or opens an interactive chat.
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
  const handoff = config?.handoffToGate !== undefined;
  const initiatorReviews = config?.reviewByInitiator === true;
  if (handoff && mode !== 'interactive') {
    throw new PlaybookGraphNodeRuleError(nodeId, `Agent task "${nodeId}" needs an Interactive agent step to hand off a proposal.`);
  }
  if (initiatorReviews && mode !== 'interactive') {
    throw new PlaybookGraphNodeRuleError(nodeId, `Agent task "${nodeId}" needs interactive mode for review by the run initiator.`);
  }
  if (mode === 'interactive') {
    if (typeof config?.repositoryRef === 'string' && config.repositoryRef.trim()) {
      throw new PlaybookGraphNodeRuleError(nodeId, `Interactive agent "${nodeId}" reads the project branch. Use an Agent task to read another commit or branch.`);
    }
    if (config?.connectorOperation !== undefined) {
      throw new PlaybookGraphNodeRuleError(nodeId, `Interactive agent "${nodeId}" cannot run an integration operation. Use an Agent task for it.`);
    }
    const hasAssignee = [config?.assigneeUserId, config?.assigneeEmail]
      .some((value) => typeof value === 'string' && value.trim().length > 0);
    if ((handoff || initiatorReviews) && (config?.assigneeUserId !== undefined || config?.assigneeEmail !== undefined)) {
      throw new PlaybookGraphNodeRuleError(nodeId, `Agent task "${nodeId}" chats with the run initiator. Remove the static assignee.`);
    }
    if (!handoff && !initiatorReviews && !hasAssignee) {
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

export function assertAgentTaskHandoffTarget(graph: PlaybookGraph | undefined, nodeId: string, gateId: unknown): void {
  const edges = graph?.edges.filter(edge => edge.from === nodeId);
  if (edges?.length !== 1 || edges[0].condition !== undefined || edges[0].to !== gateId
    || !graph?.nodes.some(target => target.id === gateId && target.stepType === 'approval-gate')) {
    throw new PlaybookGraphNodeRuleError(nodeId, `Agent task "${nodeId}" must have one unconditional connection directly to its specified approval gate.`);
  }
}

/**
 * The chat step whose approval a gate with `acceptInitiatorReview` may take. It must be the only way
 * into the gate, so what the initiator approved there is what the gate protects.
 */
export function initiatorReviewedStepBefore(graph: PlaybookGraph | undefined, gateId: string): string | null {
  const inbound = graph?.edges.filter((edge) => edge.to === gateId) ?? [];
  if (inbound.length !== 1 || inbound[0].condition !== undefined) return null;
  const source = graph?.nodes.find((node) => node.id === inbound[0].from);
  return source?.stepType === 'interactive-agent' && source.config?.reviewByInitiator === true ? source.id : null;
}

/** Publish check: every `cursor-agent` and `interactive-agent` node's config fits its step type. */
export function assertAgentTasksFitTheirSkills(
  graph: PlaybookGraph,
  _modes?: ReadonlyArray<{ nodeId: string; mode: AgentTaskMode }>,
): void {
  for (const node of graph.nodes) {
    const gateId = node.config?.handoffToGate;
    if (node.stepType === 'interactive-agent') {
      assertAgentTaskConfigForMode(node.id, node.config, 'interactive');
      if (gateId !== undefined) assertAgentTaskHandoffTarget(graph, node.id, gateId);
    } else if (node.stepType === 'cursor-agent') {
      assertAgentTaskConfigForMode(node.id, node.config, 'autonomous');
    } else {
      if (gateId !== undefined) throw new PlaybookGraphNodeRuleError(node.id, 'Only an interactive Agent task can use handoffToGate.');
      if (node.stepType === 'approval-gate' && node.config?.acceptInitiatorReview === true
        && !initiatorReviewedStepBefore(graph, node.id)) {
        throw new PlaybookGraphNodeRuleError(node.id, `Approval gate "${node.id}" can take an earlier approval only from an interactive Agent task directly before it that the run initiator reviews.`);
      }
    }
  }
}
