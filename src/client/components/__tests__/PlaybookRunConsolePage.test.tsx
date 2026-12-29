import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PlaybookRunConsolePage } from '../PlaybookRunConsolePage';
import type { PlaybookRunDetail, PlaybookStepRun } from '../../../shared/types/playbook';

const idle = { mutate: jest.fn(), isPending: false, isError: false, error: null };
let mockRun: { data?: PlaybookRunDetail; isPending: boolean; isError: boolean };

jest.mock('../../hooks/usePlaybookRuns', () => ({
  usePlaybookRun: () => mockRun,
  usePlaybookGateDecision: () => idle,
  useInteractiveAgentDecision: () => idle,
  useInteractiveAgentTurn: () => idle,
  usePlaybookStepActivity: () => ({
    data: { entries: [], agentRun: null, conversation: [] },
    isError: false,
  }),
  usePlaybookStepOutput: () => ({ data: null, isPending: false, isError: false }),
}));

jest.mock('../../hooks/usePlaybookRunInvalidation', () => ({
  usePlaybookRunInvalidation: jest.fn(),
}));

jest.mock('../ArtifactUsageStrip', () => ({
  ArtifactUsageStrip: () => null,
}));

jest.mock('../../hooks/usePlaybookCanvas', () => ({
  usePlaybookVersionGraph: () => ({
    data: {
      graph: {
        nodes: [
          { id: 'draft-node', stepType: 'cursor-agent', config: {} },
          { id: 'approve-node', stepType: 'approval-gate', config: {} },
        ],
        edges: [{ from: 'draft-node', to: 'approve-node' }],
      },
    },
    isPending: false,
    isError: false,
  }),
  usePlaybookVersionLayout: () => ({ data: undefined }),
  usePlaybookStepPalette: () => ({ data: { items: [] } }),
}));

jest.mock('../PlaybookCanvas', () => ({
  PlaybookCanvas: () => <div data-testid="canvas-stub" />,
}));

jest.mock('../PlaybookRunActions', () => ({
  PlaybookRunActions: () => <div data-testid="run-actions-stub" />,
}));

jest.mock('../../hooks/useDevWorkbench', () => ({
  useCloudAgentActivityStream: () => ({ events: [], error: null }),
}));

jest.mock('../MarkdownWithMermaid', () => ({
  MarkdownWithMermaid: ({ content }: { content: string }) => <div>{content}</div>,
}));

function step(overrides: Partial<PlaybookStepRun>): PlaybookStepRun {
  return {
    id: 'row-draft',
    runId: 'run-1',
    stepId: 'draft-node',
    stepType: 'cursor-agent',
    title: 'Draft notes',
    status: 'completed',
    agentRunId: null,
    resumeToken: null,
    outputInline: null,
    outputBlobRef: null,
    expiresAt: null,
    startedAt: '2026-12-07T10:00:00.000Z',
    completedAt: '2026-12-07T10:05:00.000Z',
    createdAt: '2026-12-07T10:00:00.000Z',
    updatedAt: '2026-12-07T10:05:00.000Z',
    ...overrides,
  } as PlaybookStepRun;
}

/** A run parked on an approval gate that follows a finished draft step. */
function parkedRun(): PlaybookRunDetail {
  return {
    runId: 'run-1',
    project: 'Apex',
    definitionId: 'def-1',
    definitionName: 'Release notes',
    definitionVersionId: 'ver-1',
    versionNumber: 2,
    status: 'suspended',
    initiatorUserId: 'user-1',
    startedAt: '2026-12-07T10:00:00.000Z',
    completedAt: null,
    steps: [
      step({}),
      step({
        id: 'row-approve',
        stepId: 'approve-node',
        stepType: 'approval-gate',
        title: 'Approve notes',
        status: 'suspended',
        completedAt: null,
        inputInline: { subject: 'Ship the notes?' },
        expiresAt: '2026-12-08T10:00:00.000Z',
      }),
    ],
    currentStepId: 'approve-node',
    suspension: {
      stepId: 'approve-node',
      reason: 'approval_gate',
      deadline: '2026-12-08T10:00:00.000Z',
    },
  };
}

function renderConsole() {
  return render(
    <MemoryRouter>
      <PlaybookRunConsolePage project="Apex" runId="run-1" />
    </MemoryRouter>,
  );
}

describe('PlaybookRunConsolePage', () => {
  beforeEach(() => {
    mockRun = { data: parkedRun(), isPending: false, isError: false };
  });

  it('lists the run steps and opens on the step waiting for a decision', () => {
    renderConsole();

    const items = screen.getAllByTestId('playbook-run-console-step');
    expect(items).toHaveLength(2);
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('playbook-live-step-decision')).toBeInTheDocument();
  });

  it('moves the workspace to a step the user picks', () => {
    renderConsole();

    fireEvent.click(screen.getAllByTestId('playbook-run-console-step')[0]);

    const workspace = screen.getByTestId('playbook-run-console-workspace');
    expect(workspace).toHaveAttribute('data-status', 'completed');
    expect(screen.queryByTestId('playbook-live-step-decision')).not.toBeInTheDocument();
  });

  it('points back to the waiting step from another step', () => {
    renderConsole();
    fireEvent.click(screen.getAllByTestId('playbook-run-console-step')[0]);

    const banner = screen.getByTestId('playbook-run-console-waiting');
    expect(banner).toHaveTextContent('waiting on an approval in Approve notes');

    fireEvent.click(within(banner).getByRole('button', { name: 'Open step' }));
    expect(screen.getByTestId('playbook-live-step-decision')).toBeInTheDocument();
    expect(screen.queryByTestId('playbook-run-console-waiting')).not.toBeInTheDocument();
  });

  it('shows the flow map only when asked', () => {
    renderConsole();

    expect(screen.queryByTestId('canvas-stub')).not.toBeInTheDocument();

    const toggle = screen.getByTestId('playbook-run-console-map-toggle');
    fireEvent.click(toggle);

    expect(screen.getByTestId('canvas-stub')).toBeInTheDocument();
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it('reports a run that failed to load', () => {
    mockRun = { data: undefined, isPending: false, isError: true };
    renderConsole();

    expect(screen.getByText('Could not load this run.')).toBeInTheDocument();
  });
});
