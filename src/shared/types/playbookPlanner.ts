import type {
  PlaybookDryRunIssue,
  PlaybookGraphEdge,
  PlaybookGraphNode,
} from './playbook';

/**
 * The proposal the prompt-to-subgraph planner returns (Item #10). The author accepts or discards
 * it. The server never writes a draft from it.
 */
export interface PlaybookSubgraphPlan {
  /** New steps only. Their ids do not clash with the draft. */
  nodes: PlaybookGraphNode[];
  /** New connections, including the connection from the selected step. */
  edges: PlaybookGraphEdge[];
  /** Problems left after the repair pass. Empty when the plan passes every publish guard. */
  issues: PlaybookDryRunIssue[];
  explanation: string;
  /** How many model passes ran: 1 for a clean first answer, 2 after a repair. */
  passes: number;
}
