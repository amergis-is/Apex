import type { PlaybookGraph, PlaybookLayoutPositions } from '../../shared/types/playbook';
import { defaultPlaybookConnectorConfig } from '../../shared/types/playbookConnectors';
import { startsWithRunNotes } from '../components/playbookStepCatalog';

export type PlaybookFlowNodeData = {
  stepType: string;
  label: string;
  config: Record<string, unknown>;
  readOnly?: boolean;
  runStatus?: string;
  /** What is wrong with this step, as the server's check words it. Empty or absent when nothing is. */
  issues?: string[];
  /** Copied from the graph node so a canvas edit does not drop a parallel split. */
  parallel?: boolean;
  /** The author's name for the step. */
  title?: string;
  /** Small chips drawn on the step, such as live counts. Only the dashboard canvas sets them. */
  badges?: PlaybookNodeBadge[];
};

/** A chip drawn on a step. The tone picks its colour and whether it pulses. */
export type PlaybookNodeBadge = {
  key: string;
  text: string;
  tone: 'active' | 'waiting' | 'danger';
  title?: string;
};

export type PlaybookFlowNode = {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: PlaybookFlowNodeData;
};

export type PlaybookFlowEdge = {
  id: string;
  source: string;
  target: string;
  data?: { condition?: string };
};

const NODE_TYPE = 'playbookStep';
const CONNECTOR_NODE_TYPE = 'playbookConnector';

export function flowNodeType(stepType: string): string {
  return stepType === 'connector' ? CONNECTOR_NODE_TYPE : NODE_TYPE;
}

export function initialStepConfig(stepType: string): Record<string, unknown> {
  if (stepType === 'connector') return defaultPlaybookConnectorConfig();
  // Without the run-context flag the server ignores the value.
  return startsWithRunNotes(stepType) ? { runContext: 'brief' } : {};
}

export function graphToFlow(
  graph: PlaybookGraph,
  positions: PlaybookLayoutPositions,
  _labels: Record<string, string>,
): { nodes: PlaybookFlowNode[]; edges: PlaybookFlowEdge[] } {
  const nodes: PlaybookFlowNode[] = graph.nodes.map((node, index) => {
    const position = positions[node.id] ?? { x: 40 + (index % 4) * 340, y: 40 + Math.floor(index / 4) * 140 };
    return {
      id: node.id,
      type: flowNodeType(node.stepType),
      position,
      data: {
        stepType: node.stepType,
        label: node.id,
        config: node.config ?? {},
        ...(node.parallel ? { parallel: true } : {}),
        ...(node.title ? { title: node.title } : {}),
      },
    };
  });

  const edges: PlaybookFlowEdge[] = graph.edges.map((edge, index) => ({
    id: `edge-${edge.from}-${edge.to}-${index}`,
    source: edge.from,
    target: edge.to,
    ...(edge.condition ? { data: { condition: edge.condition } } : {}),
  }));

  return { nodes, edges };
}

export function flowToGraph(
  nodes: PlaybookFlowNode[],
  edges: PlaybookFlowEdge[],
): PlaybookGraph {
  return {
    nodes: nodes.map((node) => ({
      id: node.id,
      stepType: node.data.stepType,
      ...(node.data.title ? { title: node.data.title } : {}),
      ...(Object.keys(node.data.config).length ? { config: node.data.config } : {}),
      ...(node.data.parallel ? { parallel: true } : {}),
    })),
    edges: edges.map((edge) => {
      const source = nodes.find((node) => node.id === edge.source);
      const condition = continuationCondition(source?.data, edge.target, edge.data?.condition);
      return {
        from: edge.source,
        to: edge.target,
        ...(condition ? { condition } : {}),
      };
    }),
  };
}

/**
 * Branch validation requires each outbound edge's `condition` to equal `whenTrue` or `whenFalse`.
 * The picker stores those as the target step id, so the edge condition is that same id. A graph
 * written by hand, such as a template, can use any name, and an edge that already has it keeps it.
 */
function continuationCondition(
  data: PlaybookFlowNodeData | undefined,
  target: string,
  existing: string | undefined,
): string | undefined {
  if (data?.stepType === 'branch') {
    if (existing && (existing === data.config.whenTrue || existing === data.config.whenFalse)) return existing;
    if (data.config.whenTrue === target) return String(data.config.whenTrue);
    if (data.config.whenFalse === target) return String(data.config.whenFalse);
    return undefined;
  }
  return existing;
}

/**
 * Rewrites a branch path that has a name of its own to the id of the step it leads to, which is the
 * form the branch settings show and edit. Returns the same graph when nothing needs a new name.
 */
export function nameBranchEdgesByTarget(graph: PlaybookGraph): PlaybookGraph {
  const renamed = new Map<string, Record<string, unknown>>();
  for (const node of graph.nodes) {
    if (node.stepType !== 'branch') continue;
    const target = (key: 'whenTrue' | 'whenFalse') =>
      graph.edges.find((edge) => edge.from === node.id && edge.condition !== undefined && edge.condition === node.config?.[key])?.to;
    const [whenTrue, whenFalse] = [target('whenTrue'), target('whenFalse')];
    // Two paths into one step need their own names, because the step id would not tell them apart.
    if (!whenTrue || !whenFalse || whenTrue === whenFalse) continue;
    if (node.config?.whenTrue === whenTrue && node.config.whenFalse === whenFalse) continue;
    renamed.set(node.id, { ...node.config, whenTrue, whenFalse });
  }
  if (renamed.size === 0) return graph;
  return {
    ...graph,
    nodes: graph.nodes.map((node) => (renamed.has(node.id) ? { ...node, config: renamed.get(node.id) } : node)),
    edges: graph.edges.map((edge) => (renamed.has(edge.from) ? { ...edge, condition: edge.to } : edge)),
  };
}

/** Make a branch step's chosen targets real outbound edges with those continuation names. */
export function syncBranchEdges(graph: PlaybookGraph): PlaybookGraph {
  const edges = graph.edges.filter((edge) => {
    const source = graph.nodes.find((node) => node.id === edge.from);
    return source?.stepType !== 'branch';
  });
  for (const node of graph.nodes) {
    if (node.stepType !== 'branch') continue;
    const seen = new Set<string>();
    for (const key of ['whenTrue', 'whenFalse'] as const) {
      const name = node.config?.[key];
      if (typeof name !== 'string' || !name || seen.has(name)) continue;
      seen.add(name);
      const existing = graph.edges.find((edge) => edge.from === node.id && edge.condition === name);
      edges.push(existing ?? { from: node.id, to: name, condition: name });
    }
  }
  return { ...graph, edges };
}

export function positionsFromNodes(nodes: PlaybookFlowNode[]): PlaybookLayoutPositions {
  const positions: PlaybookLayoutPositions = {};
  for (const node of nodes) {
    positions[node.id] = { x: node.position.x, y: node.position.y };
  }
  return positions;
}

/**
 * React Flow's drag-stop callback lists only the nodes that moved. Their new coordinates have to
 * be written over the full canvas, or every other step loses its saved position.
 */
export function positionsAfterDrag(
  existing: PlaybookFlowNode[],
  dragged: PlaybookFlowNode[],
): PlaybookLayoutPositions {
  const draggedById = new Map(dragged.map((node) => [node.id, node]));
  const merged = existing.map((node) => draggedById.get(node.id) ?? node);
  for (const node of dragged) {
    if (!existing.some((current) => current.id === node.id)) merged.push(node);
  }
  return positionsFromNodes(merged);
}

/** `notify-1`, `notify-2`, … — the lowest suffix not already used in the graph. */
export function newPlaybookNodeId(stepType: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  let suffix = 1;
  while (taken.has(`${stepType}-${suffix}`)) suffix += 1;
  return `${stepType}-${suffix}`;
}
