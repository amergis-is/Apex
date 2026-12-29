import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PlaybookSubgraphPlan } from '../../../shared/types/playbookPlanner';
import { PlaybookSuggestPopover } from '../PlaybookSuggestPopover';

const graph = {
  nodes: [{ id: 'start', stepType: 'notify', title: 'Start' }],
  edges: [],
};

function planResponse(plan: PlaybookSubgraphPlan) {
  return Promise.resolve({
    ok: true,
    json: () => Promise.resolve(plan),
  } as Response);
}

const cleanPlan: PlaybookSubgraphPlan = {
  nodes: [
    { id: 'investigate', stepType: 'cursor-agent', title: 'Investigate' },
  ],
  edges: [{ from: 'start', to: 'investigate' }],
  issues: [],
  explanation: 'One read-only agent step.',
  passes: 1,
};

function renderPopover(onApplyPlan = jest.fn()) {
  render(
    <PlaybookSuggestPopover
      project="Apex"
      definitionId="def-1"
      onApply={jest.fn()}
      planner={{ graph, selectedNodeId: 'start', onApplyPlan }}
      onClose={jest.fn()}
    />
  );
  return onApplyPlan;
}

function submitGoal(text: string) {
  fireEvent.change(screen.getByTestId('playbook-recommend-goal'), {
    target: { value: text },
  });
  fireEvent.click(screen.getByTestId('playbook-recommend-suggest'));
}

describe('PlaybookSuggestPopover planner mode', () => {
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('posts the goal, the draft, and the selected step to the planner', async () => {
    fetchMock.mockReturnValue(planResponse(cleanPlan));
    renderPopover();

    submitGoal('Investigate the errors');

    await waitFor(() =>
      expect(screen.getByTestId('playbook-plan-preview')).toBeInTheDocument()
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/playbooks/plan-subgraph');
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      project: 'Apex',
      definitionId: 'def-1',
      goal: 'Investigate the errors',
      graph,
      selectedNodeId: 'start',
    });
  });

  it('adds the accepted plan through onApplyPlan', async () => {
    fetchMock.mockReturnValue(planResponse(cleanPlan));
    const onApplyPlan = renderPopover();

    submitGoal('Investigate the errors');
    const accept = await screen.findByTestId('playbook-plan-accept');
    fireEvent.click(accept);

    expect(accept).toHaveTextContent('Add 1 step');
    expect(onApplyPlan).toHaveBeenCalledWith(cleanPlan);
  });

  it('blocks Add and shows the issues when the plan still fails a check', async () => {
    const broken: PlaybookSubgraphPlan = {
      ...cleanPlan,
      issues: [
        { nodeId: 'investigate', kind: 'graph', message: 'Unknown step type.' },
      ],
    };
    fetchMock.mockReturnValue(planResponse(broken));
    const onApplyPlan = renderPopover();

    submitGoal('Investigate the errors');
    await screen.findByTestId('playbook-plan-issues');

    expect(screen.getByTestId('playbook-plan-issues')).toHaveTextContent(
      'Unknown step type.'
    );
    expect(screen.getByTestId('playbook-plan-accept')).toBeDisabled();
    expect(onApplyPlan).not.toHaveBeenCalled();
  });

  it('shows the server error when the planner refuses the request', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: () =>
        Promise.resolve({
          error: 'The planner did not return a plan Apex could read.',
        }),
    } as Response);
    renderPopover();

    submitGoal('Investigate the errors');

    expect(await screen.findByRole('status')).toHaveTextContent(
      'The planner did not return a plan Apex could read.'
    );
  });
});
