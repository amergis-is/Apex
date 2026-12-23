import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { PlaybookGraph } from '../../../shared/types/playbook';
import type {
  PlaybookNodeTelemetry,
  PlaybookStepTelemetry,
} from '../../../shared/types/playbookTelemetry';
import {
  usePlaybookStepPalette,
  usePlaybookVersionGraph,
  usePlaybookVersionLayout,
} from '../../hooks/usePlaybookCanvas';
import { PlaybookInteractiveOverviewCanvas } from '../PlaybookInteractiveOverviewCanvas';

// The canvas is React Flow, which needs layout measurements jsdom does not have. The stub lists the
// step buttons and the badges it was given, so the overview's own behavior is what gets tested.
interface StubCanvasProps {
  graph: { nodes: Array<{ id: string }> };
  nodeBadges?: Record<string, unknown>;
  onSelectNode: (id: string | null) => void;
}

// Names starting with `mock` may be used inside jest.mock factories.
const mockCanvasStub = (props: StubCanvasProps) =>
  React.createElement(
    'div',
    { 'data-testid': 'stub-canvas' },
    Object.entries(props.nodeBadges ?? {}).map(([id, badges]) =>
      React.createElement('span', { key: id, 'data-testid': `stub-badges-${id}` }, JSON.stringify(badges)),
    ),
    props.graph.nodes.map((node) =>
      React.createElement(
        'button',
        { key: node.id, type: 'button', 'data-testid': `stub-node-${node.id}`, onClick: () => props.onSelectNode(node.id) },
        node.id,
      ),
    ),
  );

jest.mock('../PlaybookCanvas', () => ({
  PlaybookCanvas: (props: StubCanvasProps) => mockCanvasStub(props),
}));

jest.mock('../../hooks/usePlaybookCanvas', () => ({
  usePlaybookVersionGraph: jest.fn(),
  usePlaybookVersionLayout: jest.fn(),
  usePlaybookStepPalette: jest.fn(),
}));

const graph = {
  nodes: [
    { id: 'investigate', stepType: 'cursor-agent', config: {} },
    { id: 'approve', stepType: 'approval-gate', config: {} },
    { id: 'quiet', stepType: 'notify', config: {} },
  ],
  edges: [],
} as unknown as PlaybookGraph;

function node(
  overrides: Partial<PlaybookNodeTelemetry> = {}
): PlaybookNodeTelemetry {
  return {
    runningCount: 0,
    waitingCount: 0,
    finishedCount: 0,
    failedCount: 0,
    medianDurationMs: null,
    activeRunIds: [],
    failedRunIds: [],
    ...overrides,
  };
}

const telemetry: PlaybookStepTelemetry = {
  days: 14,
  windowStart: '2026-11-24T00:00:00.000Z',
  nodes: {
    investigate: node({
      runningCount: 2,
      finishedCount: 4,
      failedCount: 1,
      medianDurationMs: 100_000,
      activeRunIds: ['run-a', 'run-b'],
      failedRunIds: ['run-c'],
    }),
    approve: node({ waitingCount: 1, activeRunIds: ['run-d'] }),
  },
};

interface RenderOptions {
  publishedVersionId?: string | null;
  runFilterStepId?: string | null;
  telemetryData?: PlaybookStepTelemetry;
  onRunFilterChange?: (stepId: string | null) => void;
}

function renderCanvas(options: RenderOptions = {}) {
  const onRunFilterChange = options.onRunFilterChange ?? jest.fn();
  render(
    <MemoryRouter>
      <PlaybookInteractiveOverviewCanvas
        project="Apex"
        definitionId="def-1"
        publishedVersionId={
          options.publishedVersionId === undefined
            ? 'ver-1'
            : options.publishedVersionId
        }
        draftGraph={graph}
        telemetry={options.telemetryData ?? telemetry}
        runFilterStepId={options.runFilterStepId ?? null}
        onRunFilterChange={onRunFilterChange}
      />
    </MemoryRouter>
  );
  return { onRunFilterChange };
}

describe('PlaybookInteractiveOverviewCanvas', () => {
  beforeEach(() => {
    (usePlaybookVersionGraph as jest.Mock).mockReturnValue({
      data: { graph },
      isPending: false,
      isError: false,
    });
    (usePlaybookVersionLayout as jest.Mock).mockReturnValue({
      data: undefined,
    });
    (usePlaybookStepPalette as jest.Mock).mockReturnValue({
      data: { items: [] },
    });
  });

  it('draws live badges only for steps with activity', () => {
    renderCanvas();

    expect(screen.getByTestId('stub-badges-investigate')).toHaveTextContent(
      '2 running'
    );
    expect(screen.getByTestId('stub-badges-investigate')).toHaveTextContent(
      '25% fail'
    );
    expect(screen.getByTestId('stub-badges-approve')).toHaveTextContent(
      '1 in progress'
    );
    expect(screen.queryByTestId('stub-badges-quiet')).toBeNull();
  });

  it('opens the summary for a clicked step with its counts and active run links', () => {
    renderCanvas();

    expect(
      screen.getByText('Select a step to see its live counts and recent runs.')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('stub-node-investigate'));

    const summary = screen.getByTestId('playbook-live-canvas-summary');
    expect(
      within(summary).getByText('2 running · 0 in progress')
    ).toBeInTheDocument();
    expect(
      within(summary).getByText('3 passed · 1 failed (25%)')
    ).toBeInTheDocument();
    const links = within(summary).getAllByTestId(
      'playbook-live-canvas-run-link'
    );
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/playbooks/runs/run-a',
      '/playbooks/runs/run-b',
    ]);
  });

  it('says when a clicked step has no active run', () => {
    renderCanvas();

    fireEvent.click(screen.getByTestId('stub-node-quiet'));

    expect(screen.getByText('No active run at this step.')).toBeInTheDocument();
    expect(screen.queryByTestId('playbook-live-canvas-run-link')).toBeNull();
  });

  it('filters the run list to the selected step and clears the filter', () => {
    const { onRunFilterChange } = renderCanvas();
    fireEvent.click(screen.getByTestId('stub-node-investigate'));

    fireEvent.click(screen.getByTestId('playbook-live-canvas-filter'));
    expect(onRunFilterChange).toHaveBeenLastCalledWith('investigate');
  });

  it('shows the clear action when the list is already filtered to the selected step', () => {
    const onRunFilterChange = jest.fn();
    renderCanvas({ runFilterStepId: 'investigate', onRunFilterChange });
    fireEvent.click(screen.getByTestId('stub-node-investigate'));

    const filter = screen.getByTestId('playbook-live-canvas-filter');
    expect(filter).toHaveTextContent('Show all runs');
    expect(filter).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(filter);
    expect(onRunFilterChange).toHaveBeenLastCalledWith(null);
  });

  it('draws the draft with no counts before the first publish', () => {
    (usePlaybookVersionGraph as jest.Mock).mockReturnValue({
      data: undefined,
      isPending: false,
      isError: false,
    });
    renderCanvas({
      publishedVersionId: null,
      telemetryData: { ...telemetry, nodes: {} },
    });

    expect(screen.getByTestId('stub-node-investigate')).toBeInTheDocument();
    expect(screen.queryByTestId('stub-badges-investigate')).toBeNull();
    expect(usePlaybookVersionGraph).toHaveBeenLastCalledWith(
      'Apex',
      'def-1',
      null,
      true
    );
  });
});
