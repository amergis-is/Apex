import type {
  PlaybookGraphEdge,
  PlaybookGraphNode,
  PlaybookLayoutPositions,
} from '../../shared/types/playbook';

/** Horizontal distance between two steps in the same chain. Matches the canvas's own spacing. */
export const PLAN_COLUMN_WIDTH = 340;
/** Vertical distance between two steps that sit in the same column. */
export const PLAN_ROW_HEIGHT = 120;

/**
 * Places a planned subgraph to the right of its anchor. A step's column is its longest distance
 * from a root of the plan, so a chain runs left to right and a branch fans out in rows. Edges that
 * point back into the plan are ignored for placement, so a cycle cannot stop the placement.
 */
export function placePlanNodes(
  nodes: PlaybookGraphNode[],
  edges: PlaybookGraphEdge[],
  start: { x: number; y: number }
): PlaybookLayoutPositions {
  const ids = new Set(nodes.map((node) => node.id));
  const depth = new Map<string, number>();
  for (const node of nodes) depth.set(node.id, 0);

  // Each pass relaxes every edge once. A DAG settles within nodes.length passes.
  const inPlan = edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false;
    for (const edge of inPlan) {
      const next = (depth.get(edge.from) ?? 0) + 1;
      if (next > (depth.get(edge.to) ?? 0) && next < nodes.length) {
        depth.set(edge.to, next);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const rowInColumn = new Map<number, number>();
  const positions: PlaybookLayoutPositions = {};
  for (const node of nodes) {
    const column = depth.get(node.id) ?? 0;
    const row = rowInColumn.get(column) ?? 0;
    rowInColumn.set(column, row + 1);
    positions[node.id] = {
      x: start.x + column * PLAN_COLUMN_WIDTH,
      y: start.y + row * PLAN_ROW_HEIGHT,
    };
  }
  return positions;
}
