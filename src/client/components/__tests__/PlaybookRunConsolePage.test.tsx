import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { PlaybookRunConsolePage } from '../PlaybookRunConsolePage';
import { STEPS_COLLAPSED_STORAGE_KEY } from '../PlaybookRunConsoleSteps';
import type { PlaybookGraph, PlaybookRunDetail, PlaybookStepRun } from '../../../shared/types/playbook';

const idle = { mutate: jest.fn(), isPending: false, isError: false, error: null };
let mockRun: { data?: PlaybookRunDetail; isPending: boolean; isError: boolean };

jest.mock('../../hooks/usePlaybookRuns', () => ({
  usePlaybookRun: () => mockRun,
  usePlaybookRunWithCurrentNotes: (_project: string, run: unknown) => run,
  usePlaybookGateDecision: () => idle,
  useInteractiveAgentDecision: () => idle,
  useInteractiveAgentTurn: () => idle,
  useRefreshPlaybookStep: () => jest.fn(),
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
  ArtifactUsageStrip: ({ visible }: { visible: boolean }) =>
    visible ? <div data-testid="usage-stub" /> : null,
}));

let mockGraph: PlaybookGraph;

jest.mock('../../hooks/usePlaybookCanvas', () => ({
  usePlaybookVersionGraph: () => ({ data: { graph: mockGraph }, isPending: false, isError: false }),
  usePlaybookVersionLayout: () => ({ data: undefined }),
  usePlaybookStepPalette: () => ({ data: { items: [] } }),
}));

jest.mock('../../utils/playbookCanvasLayout', () => ({
  layoutPlaybookGraph: jest.fn(),
  positionsOverlap: () => false,
}));

jest.mock('../PlaybookCanvas', () => ({
  PlaybookCanvas: ({ graph, onSelectNode }: {
    graph: PlaybookGraph;
    onSelectNode: (id: string | null) => void;
  }) => (
    <div data-testid="canvas-stub">
      {graph.nodes.map((node) => (
        <button key={node.id} type="button" onClick={() => onSelectNode(node.id)}>
          {`node ${node.id}`}
        </button>
      ))}
    </div>
  ),
}));

jest.mock('../PlaybookRunActions', () => ({
  PlaybookRunActions: () => <div data-testid="run-actions-stub" />,
}));

jest.mock('../../hooks/useDevWorkbench', () => ({
  usePlaybookCloudAgentActivityStream: () => ({ events: [], error: null }),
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

const SearchProbe = () => <output data-testid="search">{useLocation().search}</output>;

function renderConsole(entry = '/playbooks/runs/run-1') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <PlaybookRunConsolePage project="Apex" runId="run-1" />
      <SearchProbe />
    </MemoryRouter>,
  );
}

const workspaceTab = () => screen.getByRole('tab', { name: 'Workspace' });
const mapTab = () => screen.getByTestId('playbook-run-console-map-toggle');

describe('PlaybookRunConsolePage', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockRun = { data: parkedRun(), isPending: false, isError: false };
    mockGraph = {
      nodes: [
        { id: 'draft-node', stepType: 'cursor-agent' },
        { id: 'approve-node', stepType: 'approval-gate' },
      ],
      edges: [{ from: 'draft-node', to: 'approve-node' }],
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('lists the run steps and opens on the step waiting for a decision', () => {
    renderConsole();

    const items = screen.getAllByTestId('playbook-run-console-step');
    expect(items).toHaveLength(2);
    expect(items[1]).toHaveAttribute('aria-current', 'step');
    expect(items[1]).toHaveTextContent('Needs approval');
    expect(screen.getByTestId('playbook-live-step-decision')).toBeInTheDocument();
  });

  it('opens a past run that failed at a removed step type', () => {
    const reason = 'Unknown Playbook step type "ingest-artifact". Registered types: notify.';
    const run = parkedRun();
    run.status = 'failed';
    run.suspension = null;
    run.completedAt = '2026-12-07T10:06:00.000Z';
    run.currentStepId = 'ingest-node';
    run.steps[1] = step({
      id: 'row-ingest',
      stepId: 'ingest-node',
      stepType: 'ingest-artifact',
      title: undefined,
      status: 'failed',
      outputInline: { error: reason },
    });
    mockRun = { data: run, isPending: false, isError: false };
    mockGraph = {
      nodes: [
        { id: 'draft-node', stepType: 'cursor-agent' },
        { id: 'ingest-node', stepType: 'ingest-artifact', config: { documentType: 'design_doc' } },
      ],
      edges: [{ from: 'draft-node', to: 'ingest-node' }],
    };
    renderConsole();

    const items = screen.getAllByTestId('playbook-run-console-step');
    expect(items).toHaveLength(2);
    expect(items[1]).toHaveTextContent('ingest-artifact');
    fireEvent.click(items[1]);
    const workspace = screen.getByTestId('playbook-run-console-workspace');
    expect(workspace).toHaveAttribute('data-status', 'failed');
    expect(workspace).toHaveTextContent('Unknown Playbook step type');
  });

  it('moves the workspace to a step the user picks', () => {
    renderConsole();

    fireEvent.click(screen.getAllByTestId('playbook-run-console-step')[0]);

    const workspace = screen.getByTestId('playbook-run-console-workspace');
    expect(workspace).toHaveAttribute('data-status', 'completed');
    expect(screen.queryByTestId('playbook-live-step-decision')).not.toBeInTheDocument();
  });

  it('points back to the waiting step only from another step', () => {
    renderConsole();
    expect(screen.queryByTestId('playbook-run-console-waiting')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId('playbook-run-console-step')[0]);

    const banner = screen.getByTestId('playbook-run-console-waiting');
    expect(banner).toHaveTextContent('waiting on an approval in Approve notes');

    fireEvent.click(within(banner).getByRole('button', { name: 'Open step' }));
    expect(screen.getByTestId('playbook-live-step-decision')).toBeInTheDocument();
    expect(screen.queryByTestId('playbook-run-console-waiting')).not.toBeInTheDocument();
  });

  it('jumps back to a step that is running', () => {
    const run = parkedRun();
    run.status = 'running';
    run.suspension = null;
    run.steps[1] = { ...run.steps[1], status: 'running' };
    mockRun = { data: run, isPending: false, isError: false };
    renderConsole();
    expect(screen.queryByTestId('playbook-run-console-jump')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByTestId('playbook-run-console-step')[0]);
    fireEvent.click(screen.getByTestId('playbook-run-console-jump'));

    expect(screen.getAllByTestId('playbook-run-console-step')[1]).toHaveAttribute('aria-current', 'step');
    expect(screen.queryByTestId('playbook-run-console-jump')).not.toBeInTheDocument();
  });

  it('moves on with the run after a decision on a step the user picked', () => {
    const page = () => (
      <MemoryRouter><PlaybookRunConsolePage project="Apex" runId="run-1" /></MemoryRouter>
    );
    const { rerender } = render(page());
    fireEvent.click(screen.getAllByTestId('playbook-run-console-step')[1]);

    const run = parkedRun();
    run.status = 'running';
    run.suspension = null;
    run.steps[1] = { ...run.steps[1], status: 'completed', outputInline: { decision: 'approved' } };
    run.steps.push(step({ id: 'row-next', stepId: 'next-node', title: 'Send notes', status: 'running', completedAt: null }));
    mockRun = { data: run, isPending: false, isError: false };
    rerender(page());

    expect(screen.getAllByTestId('playbook-run-console-step')[2]).toHaveAttribute('aria-current', 'step');
  });

  it('moves on when a running step the user picked finishes, but keeps a finished step open', () => {
    const page = () => (
      <MemoryRouter><PlaybookRunConsolePage project="Apex" runId="run-1" /></MemoryRouter>
    );
    const run = parkedRun();
    run.status = 'running';
    run.suspension = null;
    run.steps[1] = step({ id: 'row-build', stepId: 'build-node', title: 'Build', status: 'running', completedAt: null });
    mockRun = { data: run, isPending: false, isError: false };
    const { rerender } = render(page());
    const items = () => screen.getAllByTestId('playbook-run-console-step');
    fireEvent.click(items()[1]);

    const next = { ...run, steps: [run.steps[0], { ...run.steps[1], status: 'completed' as const },
      step({ id: 'row-next', stepId: 'next-node', title: 'Send notes', status: 'running', completedAt: null })] };
    mockRun = { data: next, isPending: false, isError: false };
    rerender(page());
    expect(items()[2]).toHaveAttribute('aria-current', 'step');

    fireEvent.click(items()[0]);
    mockRun = { data: { ...next, steps: next.steps.map((item) => ({ ...item })) }, isPending: false, isError: false };
    rerender(page());
    expect(items()[0]).toHaveAttribute('aria-current', 'step');
  });

  it('puts the declared outcome and links at the top of a finished run', () => {
    const run = parkedRun();
    run.status = 'completed';
    run.suspension = null;
    run.steps = [
      step({ id: 'row-build', stepId: 'build', outputInline: { links: [{ label: 'Work item #42', url: 'https://dev.azure.com/org/proj/_workitems/edit/42' }] } }),
      step({
        id: 'row-review',
        stepId: 'review',
        title: 'Review',
        inputInline: { outcomes: ['approved', 'changes-requested'], attentionOutcomes: ['changes-requested'] },
        outputInline: { outcome: 'changes-requested' },
      }),
      step({ id: 'row-end', stepId: 'end' }),
    ];
    mockRun = { data: run, isPending: false, isError: false };
    renderConsole();

    const result = screen.getByTestId('playbook-run-result');
    expect(result).toHaveTextContent('Result: Changes requested');
    expect(screen.getByText('Completed · Changes requested')).toBeInTheDocument();
    expect(within(result).getByRole('link', { name: 'Work item #42' })).toHaveAttribute('href', 'https://dev.azure.com/org/proj/_workitems/edit/42');
    fireEvent.click(screen.getByTestId('playbook-run-result-open-step'));
    expect(screen.getAllByTestId('playbook-run-console-step')[1]).toHaveAttribute('aria-current', 'step');
  });

  it('reports a run that failed to load', () => {
    mockRun = { data: undefined, isPending: false, isError: true };
    renderConsole();

    expect(screen.getByText('Could not load this run.')).toBeInTheDocument();
  });

  it('keeps the workspace when a later refresh fails', () => {
    mockRun = { data: parkedRun(), isPending: false, isError: true };
    renderConsole();

    expect(screen.getByTestId('playbook-live-step-decision')).toBeInTheDocument();
  });

  describe('view switch', () => {
    it('starts on Workspace and does not mount the map', () => {
      renderConsole();

      expect(workspaceTab()).toHaveAttribute('aria-selected', 'true');
      expect(mapTab()).toHaveAttribute('aria-selected', 'false');
      expect(screen.getByTestId('playbook-run-console-map')).toHaveAttribute('hidden');
      expect(screen.queryByTestId('canvas-stub')).not.toBeInTheDocument();
    });

    it('opens on the map from the URL', () => {
      renderConsole('/playbooks/runs/run-1?view=map');

      expect(mapTab()).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('canvas-stub')).toBeInTheDocument();
      expect(screen.getByTestId('playbook-run-console-workspace-view')).toHaveAttribute('inert');
    });

    it('writes the view to the URL and keeps the other query params', () => {
      renderConsole('/playbooks/runs/run-1?project=Apex');

      fireEvent.click(mapTab());
      expect(screen.getByTestId('search')).toHaveTextContent('?project=Apex&view=map');

      fireEvent.click(workspaceTab());
      expect(screen.getByTestId('search').textContent).toBe('?project=Apex');
    });

    it('moves between the views with the arrow keys', () => {
      renderConsole();

      workspaceTab().focus();
      fireEvent.keyDown(workspaceTab(), { key: 'ArrowRight' });
      expect(mapTab()).toHaveAttribute('aria-selected', 'true');
      expect(mapTab()).toHaveFocus();

      fireEvent.keyDown(mapTab(), { key: 'ArrowLeft' });
      expect(workspaceTab()).toHaveAttribute('aria-selected', 'true');
      expect(workspaceTab()).toHaveFocus();
    });

    it('keeps typed text and the same workspace after a visit to the map', () => {
      renderConsole();
      const note = screen.getByTestId('playbook-live-step-note');
      fireEvent.change(note, { target: { value: 'Half a thought' } });

      fireEvent.click(mapTab());
      expect(screen.getByTestId('playbook-run-console-workspace-view')).toHaveAttribute('inert');
      expect(screen.getByTestId('playbook-live-step-note')).toBe(note);

      fireEvent.click(workspaceTab());
      expect(screen.getByTestId('playbook-run-console-workspace-view')).not.toHaveAttribute('inert');
      expect(screen.getByTestId('playbook-live-step-note')).toBe(note);
      expect(note).toHaveValue('Half a thought');
    });

    it('opens a step that ran from the map', () => {
      renderConsole('/playbooks/runs/run-1?view=map');

      fireEvent.click(screen.getByRole('button', { name: 'node draft-node' }));

      expect(workspaceTab()).toHaveAttribute('aria-selected', 'true');
      expect(screen.getAllByTestId('playbook-run-console-step')[0]).toHaveAttribute('aria-current', 'step');
      expect(screen.getByRole('region', { name: 'Step workspace' })).toHaveFocus();
    });

    it('says so when a step on the map has not run', () => {
      mockGraph.nodes.push({ id: 'publish-node', stepType: 'notify', title: 'Tell the team' });
      renderConsole('/playbooks/runs/run-1?view=map');

      fireEvent.click(screen.getByRole('button', { name: 'node publish-node' }));

      expect(mapTab()).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('playbook-run-console-map-not-run'))
        .toHaveTextContent('Tell the team has not run yet');
    });

    it('leads from the map to the step that needs attention', () => {
      renderConsole();
      fireEvent.click(screen.getAllByTestId('playbook-run-console-step')[0]);
      fireEvent.click(mapTab());

      expect(screen.getByTestId('playbook-run-console-map-summary'))
        .toHaveTextContent('Approve notes · Needs approval');
      fireEvent.click(screen.getByTestId('playbook-run-console-map-focus'));

      expect(workspaceTab()).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByTestId('playbook-live-step-decision')).toBeInTheDocument();
    });
  });

  describe('step list', () => {
    const toggle = () => screen.getByTestId('playbook-run-console-steps-toggle');

    it('collapses to named icons and remembers the choice', () => {
      const { unmount } = renderConsole();
      expect(toggle()).toHaveAttribute('aria-expanded', 'true');

      fireEvent.click(toggle());
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
      const waiting = screen.getByRole('button', { name: /^Step 2: Approve notes · Needs approval/ });
      expect(waiting).toHaveAttribute('data-waiting', 'true');
      expect(waiting).toHaveAttribute('title', expect.stringContaining('Approve notes'));
      expect(window.localStorage.getItem(STEPS_COLLAPSED_STORAGE_KEY)).toBe('true');

      unmount();
      renderConsole();
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(toggle());
      expect(window.localStorage.getItem(STEPS_COLLAPSED_STORAGE_KEY)).toBe('false');
    });

    it('still collapses when storage is blocked', () => {
      jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
      renderConsole();

      fireEvent.click(toggle());
      expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    });

    it('shows the steps ahead up to the first branch, and they cannot be clicked', () => {
      mockGraph = {
        nodes: [
          ...mockGraph.nodes,
          { id: 'pick', stepType: 'branch' },
          { id: 'ship', stepType: 'notify', title: 'Ship it' },
          { id: 'drop', stepType: 'notify', title: 'Drop it' },
        ],
        edges: [
          ...mockGraph.edges,
          { from: 'approve-node', to: 'pick' },
          { from: 'pick', to: 'ship', condition: 'ship' },
          { from: 'pick', to: 'drop', condition: 'drop' },
        ],
      };
      renderConsole();

      const upcoming = screen.getAllByTestId('playbook-run-console-upcoming');
      expect(upcoming).toHaveLength(1);
      expect(upcoming[0]).toHaveTextContent('3');
      expect(within(upcoming[0]).queryByRole('button')).not.toBeInTheDocument();
      expect(screen.getByTestId('playbook-run-console-undecided')).toBeInTheDocument();
      expect(screen.queryByText('Ship it')).not.toBeInTheDocument();
    });
  });

  describe('header', () => {
    it('uses the playbook name as the title and names the person who started the run', () => {
      mockRun.data!.initiatorName = 'Ryan Miller';
      renderConsole();

      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Release notes');
      expect(screen.getByTestId('playbook-run-console-started')).toHaveTextContent(/ago by Ryan Miller$/);
    });

    it.each([null, undefined])('leaves the person out when the name is %s', (initiatorName) => {
      mockRun.data!.initiatorName = initiatorName;
      renderConsole();

      expect(screen.getByTestId('playbook-run-console-started')).toHaveTextContent(/ago$/);
      expect(screen.queryByText(/user-1/)).not.toBeInTheDocument();
    });

    it('keeps the technical detail behind Run details', () => {
      renderConsole();
      const details = screen.getByTestId('playbook-run-console-details');
      expect(details).toHaveAttribute('hidden');
      expect(screen.queryByTestId('usage-stub')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Run details' }));
      expect(details).not.toHaveAttribute('hidden');
      expect(details).toHaveTextContent('Version 2');
      expect(screen.getByTestId('usage-stub')).toBeInTheDocument();
    });
  });
});
