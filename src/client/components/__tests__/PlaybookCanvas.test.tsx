/**
 * A saved graph can hold a step type that Apex has since removed. The canvas must still draw it,
 * under its raw type name, and let the author delete it.
 *
 * jsdom has no layout, so React Flow is replaced. The stub renders the real node components.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { PlaybookGraph } from '../../../shared/types/playbook';

type StubNode = { id: string; type: string; data: Record<string, unknown>; selected?: boolean };
type StubEdge = { id: string; source: string; target: string };
interface StubFlowProps {
  nodes: StubNode[];
  edges: StubEdge[];
  nodeTypes: Record<string, React.ComponentType<Record<string, unknown>>>;
  deleteKeyCode: string[] | null;
  onDelete: (deleted: { nodes: StubNode[]; edges: StubEdge[] }) => void;
  onNodeClick: (event: unknown, node: StubNode) => void;
}

jest.mock('@xyflow/react', () => {
  const react = jest.requireActual<typeof import('react')>('react');
  const useItems = (initial: unknown[]) => {
    const [items, setItems] = react.useState(initial);
    return [items, setItems, jest.fn()];
  };
  const updateNodeInternals = jest.fn();
  return {
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    ReactFlow: ({ nodes, edges, nodeTypes, deleteKeyCode, onDelete, onNodeClick }: StubFlowProps) => (
      <div data-testid="flow-stub">
        {nodes.map((node) => {
          const NodeComponent = nodeTypes[node.type];
          return (
            <div key={node.id} data-testid={`flow-node-${node.id}`} onClick={(event) => onNodeClick(event, node)}>
              <NodeComponent id={node.id} data={node.data} selected={node.selected} />
              {deleteKeyCode ? (
                <button
                  type="button"
                  onClick={() => onDelete({
                    nodes: [node],
                    edges: edges.filter((edge) => edge.source === node.id || edge.target === node.id),
                  })}
                >
                  {`delete ${node.id}`}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>
    ),
    Background: () => null,
    BackgroundVariant: { Dots: 'dots' },
    Controls: () => null,
    Handle: () => null,
    MarkerType: { ArrowClosed: 'arrowclosed' },
    Position: { Left: 'left', Right: 'right' },
    addEdge: (edge: StubEdge, edges: StubEdge[]) => [...edges, edge],
    useNodesState: useItems,
    useEdgesState: useItems,
    useReactFlow: () => ({ screenToFlowPosition: (point: unknown) => point }),
    useUpdateNodeInternals: () => updateNodeInternals,
  };
});

import { PlaybookCanvas } from '../PlaybookCanvas';

const OLD_GRAPH: PlaybookGraph = {
  nodes: [
    { id: 'start', stepType: 'notify', title: 'Start', config: { title: 'Start' } },
    {
      id: 'ingest',
      stepType: 'ingest-artifact',
      config: { documentType: 'design_doc', documentId: 'doc-1', validationThreadId: 'thread-1' },
    },
    { id: 'finish', stepType: 'notify', title: 'Finish', config: { title: 'Finish' } },
  ],
  edges: [{ from: 'start', to: 'ingest' }, { from: 'ingest', to: 'finish' }],
};
const POSITIONS = { start: { x: 0, y: 0 }, ingest: { x: 200, y: 0 }, finish: { x: 400, y: 0 } };
// The labels come from the server step list, so an unregistered type has none.
const STEP_LABELS = { notify: 'Notify' };

describe('PlaybookCanvas with a removed step type', () => {
  it('draws the step under its raw type name in the generic group', () => {
    render(<PlaybookCanvas graph={OLD_GRAPH} positions={POSITIONS} stepLabels={STEP_LABELS} />);

    const node = screen.getByTestId('playbook-canvas-node-ingest-artifact');
    expect(node).toHaveTextContent('ingest-artifact');
    expect(node).toHaveAttribute('data-group', 'Other');
    expect(screen.getAllByTestId('playbook-canvas-node-notify')).toHaveLength(2);
  });

  it('selects the step, then deletes it with its connections', () => {
    const onSelectNode = jest.fn();
    const onGraphChange = jest.fn();
    render(
      <PlaybookCanvas
        graph={OLD_GRAPH}
        positions={POSITIONS}
        stepLabels={STEP_LABELS}
        onSelectNode={onSelectNode}
        onGraphChange={onGraphChange}
      />,
    );

    fireEvent.click(screen.getByTestId('flow-node-ingest'));
    expect(onSelectNode).toHaveBeenLastCalledWith('ingest');

    fireEvent.click(screen.getByRole('button', { name: 'delete ingest' }));
    const saved = onGraphChange.mock.calls[onGraphChange.mock.calls.length - 1][0] as PlaybookGraph;
    expect(saved.nodes.map((entry) => entry.id)).toEqual(['start', 'finish']);
    expect(saved.edges).toEqual([]);
    expect(screen.queryByTestId('playbook-canvas-node-ingest-artifact')).not.toBeInTheDocument();
  });

  it('draws a past run read-only, with the step failed', () => {
    render(
      <PlaybookCanvas
        graph={OLD_GRAPH}
        positions={POSITIONS}
        stepLabels={STEP_LABELS}
        readOnly
        stepStatusByNodeId={{ start: 'completed', ingest: 'failed' }}
      />,
    );

    const node = screen.getByTestId('playbook-canvas-node-ingest-artifact');
    expect(node).toHaveTextContent('ingest-artifact');
    expect(node).toHaveTextContent('Failed');
    expect(screen.queryByRole('button', { name: 'delete ingest' })).not.toBeInTheDocument();
  });
});
