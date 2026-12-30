import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DesktopOnboardingGate, DesktopOnboardingStatus } from '../DesktopOnboarding';
import type {
  DesktopCloneProgressEvent,
  DesktopOnboardingState,
  DesktopOrgTeam,
  DesktopWorkspaceUpdateStatus,
} from '../../utils/desktopHomeChatBridge';

const USER = {
  id: 'u1',
  displayName: 'Demo User',
  email: 'demo@example.com',
  orgName: 'Amergis',
  authMode: 'demo' as const,
};
const REPO = { id: 'r1', name: 'ai-pilot', projectName: 'Apex', defaultBranch: 'main' };
const TEAM: DesktopOrgTeam = {
  id: 't1',
  name: 'Platform Team',
  status: 'approved',
  repositoryNames: ['ai-pilot'],
  repos: [REPO],
  description: 'For people who build Apex.',
  rules: '',
};
const OPEN_TEAM: DesktopOrgTeam = { ...TEAM, status: 'none', repos: [] };
const CLONE = { repoId: 'r1', localPath: '/tmp/ApexRepos/Apex/ai-pilot', status: 'demo' as const };

function makeState(overrides: Partial<DesktopOnboardingState> = {}): DesktopOnboardingState {
  return {
    step: 'complete',
    user: USER,
    teams: [TEAM],
    repos: [REPO],
    clones: [CLONE],
    downloading: false,
    cloneParentDir: '/tmp/ApexRepos',
    skippedForAdmin: false,
    ...overrides,
  };
}

function makeUpdateStatus(
  overrides: Partial<DesktopWorkspaceUpdateStatus> = {},
): DesktopWorkspaceUpdateStatus {
  return {
    available: true,
    updating: false,
    waitingForChat: false,
    lastUpdatedAt: new Date(Date.now() - 10 * 60_000 - 5_000).toISOString(),
    repos: [{ repoId: 'r1', state: 'current' }],
    ...overrides,
  };
}

function installBridge(
  startState: DesktopOnboardingState,
  updateStatus: DesktopWorkspaceUpdateStatus = makeUpdateStatus({ available: false }),
) {
  let state = startState;
  const bridge = {
    getOnboardingState: jest.fn(async () => state),
    joinTeams: jest.fn(async (teamIds: string[]) => {
      state = {
        ...state,
        step: 'waiting',
        teams: state.teams.map((team) =>
          teamIds.includes(team.id) ? { ...team, status: 'pending' as const } : team,
        ),
      };
      return state;
    }),
    cancelTeamRequest: jest.fn(async () => {
      state = { ...state, step: 'select-team', teams: [OPEN_TEAM] };
      return state;
    }),
    skipForAdmin: jest.fn(async () => {
      state = { ...state, step: 'complete', skippedForAdmin: true };
      return state;
    }),
    cancelClone: jest.fn(async () => state),
    pickCloneParentDir: jest.fn(async () => null),
    subscribeCloneProgress: jest.fn(
      (_onEvent: (event: DesktopCloneProgressEvent) => void) => () => {},
    ),
    resetOnboarding: jest.fn(async () => {
      state = makeState({ step: 'sign-in', user: null, teams: [], repos: [], clones: [] });
      return state;
    }),
    startBackgroundClone: jest.fn(async () => {
      state = { ...state, step: 'complete', clones: [CLONE] };
      return state;
    }),
    startWorkspaceSetup: jest.fn(async () => {
      state = { ...state, step: 'clone', skippedForAdmin: false, repos: [REPO], clones: [] };
      return state;
    }),
    getWorkspaceUpdateStatus: jest.fn(async () => updateStatus),
    updateWorkspaceNow: jest.fn(async () => ({ ...updateStatus, updating: true })),
  };
  (window as Window & { apexDesktop?: unknown }).apexDesktop = bridge;
  return bridge;
}

function renderStatus() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <DesktopOnboardingStatus>
        <div data-testid="app-content">App content</div>
      </DesktopOnboardingStatus>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  delete (window as Window & { apexDesktop?: unknown }).apexDesktop;
  jest.clearAllMocks();
});

describe('DesktopOnboardingStatus', () => {
  it('does not clone when setup is already complete', async () => {
    const bridge = installBridge(makeState());
    renderStatus();

    expect(await screen.findByTestId('app-content')).toBeInTheDocument();
    expect(screen.getByTestId('desktop-workspace-button')).toHaveTextContent('Files saved');
    expect(bridge.startBackgroundClone).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('desktop-workspace-button'));
    expect(screen.getByTestId('desktop-workspace-panel')).toBeInTheDocument();
    expect(screen.getByTestId('desktop-workspace-repo-r1')).toHaveTextContent('Saved');
    expect(screen.getByTestId('desktop-workspace-parent')).toHaveTextContent('/tmp/ApexRepos');
  });

  it('asks to join another team from the panel', async () => {
    const other: DesktopOrgTeam = { ...OPEN_TEAM, id: 't2', name: 'Support' };
    const bridge = installBridge(makeState({ teams: [TEAM, other] }));
    renderStatus();

    fireEvent.click(await screen.findByTestId('desktop-workspace-button'));
    expect(screen.getByTestId('desktop-workspace-team-t1')).toHaveTextContent('Joined');
    fireEvent.click(screen.getByTestId('desktop-workspace-join-t2'));
    await waitFor(() => expect(bridge.joinTeams).toHaveBeenCalledWith(['t2']));
  });

  it('offers to save files that are missing after setup', async () => {
    const bridge = installBridge(makeState({ clones: [] }));
    renderStatus();

    const button = await screen.findByTestId('desktop-workspace-button');
    expect(button).toHaveTextContent('Files not saved');
    fireEvent.click(button);
    fireEvent.click(screen.getByTestId('desktop-workspace-save-btn'));
    await waitFor(() => expect(bridge.startBackgroundClone).toHaveBeenCalledTimes(1));
  });

  it('lets a platform admin start workspace setup from the panel', async () => {
    const bridge = installBridge(
      makeState({
        step: 'complete',
        skippedForAdmin: true,
        repos: [],
        clones: [],
      }),
    );
    renderStatus();

    fireEvent.click(await screen.findByTestId('desktop-workspace-button'));
    expect(screen.getByText(/platform admin/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('desktop-workspace-admin-setup'));
    await waitFor(() => {
      expect(bridge.startWorkspaceSetup).toHaveBeenCalledTimes(1);
    });
    expect(bridge.startBackgroundClone).not.toHaveBeenCalled();
  });

  it('shows the last update time and starts an update', async () => {
    const bridge = installBridge(makeState(), makeUpdateStatus());
    renderStatus();
    fireEvent.click(await screen.findByTestId('desktop-workspace-button'));

    expect(await screen.findByTestId('desktop-workspace-update-status')).toHaveTextContent(
      'Updated 10 minutes ago',
    );
    expect(screen.queryByTestId('desktop-workspace-repo-update-r1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('desktop-workspace-update-now'));
    await waitFor(() => {
      expect(screen.getByTestId('desktop-workspace-update-status')).toHaveTextContent('Updating…');
    });
    expect(bridge.updateWorkspaceNow).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('desktop-workspace-update-now')).toBeDisabled();
  });

  it('shows why an update is paused', async () => {
    installBridge(
      makeState(),
      makeUpdateStatus({
        lastUpdatedAt: null,
        repos: [
          { repoId: 'r1', state: 'paused', message: 'Update paused: you have local changes' },
        ],
      }),
    );
    renderStatus();
    fireEvent.click(await screen.findByTestId('desktop-workspace-button'));

    expect(await screen.findByTestId('desktop-workspace-repo-update-r1')).toHaveTextContent(
      'Update paused: you have local changes',
    );
    expect(screen.getByTestId('desktop-workspace-update-status')).toHaveTextContent(
      'Not updated yet',
    );
  });

  it('says that an update waits for the chat reply', async () => {
    installBridge(makeState(), makeUpdateStatus({ updating: true, waitingForChat: true }));
    renderStatus();
    fireEvent.click(await screen.findByTestId('desktop-workspace-button'));

    expect(await screen.findByTestId('desktop-workspace-update-status')).toHaveTextContent(
      'Waiting for the chat reply to end…',
    );
    expect(screen.getByTestId('desktop-workspace-update-now')).toBeDisabled();
  });

  it('hides update controls when updates are not available', async () => {
    const bridge = installBridge(makeState());
    renderStatus();
    fireEvent.click(await screen.findByTestId('desktop-workspace-button'));

    await waitFor(() => {
      expect(bridge.getWorkspaceUpdateStatus).toHaveBeenCalled();
    });
    expect(screen.queryByTestId('desktop-workspace-update-now')).not.toBeInTheDocument();
  });

  it('shows only the app when there is no desktop bridge', async () => {
    renderStatus();

    expect(screen.getByTestId('app-content')).toBeInTheDocument();
    expect(screen.queryByTestId('desktop-workspace-button')).not.toBeInTheDocument();
  });
});

describe('DesktopOnboardingGate', () => {
  function renderGate(onStartChat?: (message: string) => void): void {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <DesktopOnboardingGate onStartChat={onStartChat}>
          <div data-testid="app-content">App</div>
        </DesktopOnboardingGate>
      </QueryClientProvider>,
    );
  }

  it('goes from the team choice to the waiting screen and back', async () => {
    const bridge = installBridge(
      makeState({ step: 'select-team', teams: [OPEN_TEAM], repos: [], clones: [] }),
    );
    renderGate();

    expect(await screen.findByTestId('desktop-onboarding-join-btn')).toBeDisabled();
    expect(screen.getByText('For people who build Apex.')).toBeInTheDocument();
    expect(screen.getByTestId('desktop-onboarding-team-details-t1')).not.toHaveAttribute('open');
    fireEvent.click(screen.getByTestId('desktop-onboarding-team-t1'));
    fireEvent.click(screen.getByTestId('desktop-onboarding-join-btn'));

    expect(await screen.findByTestId('desktop-onboarding-waiting-step')).toBeInTheDocument();
    expect(screen.getByText('Admin review').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText('You do not need to wait here.')).toBeInTheDocument();
    expect(bridge.joinTeams).toHaveBeenCalledWith(['t1']);
    expect(screen.queryByTestId('app-content')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('desktop-onboarding-cancel-request-t1'));
    expect(await screen.findByTestId('desktop-onboarding-team-step')).toBeInTheDocument();
  });

  it('starts setup on its own, then sends the chosen starter question', async () => {
    const onStartChat = jest.fn();
    const bridge = installBridge(makeState({ step: 'clone', clones: [] }));
    renderGate(onStartChat);

    expect(await screen.findByTestId('desktop-onboarding-all-set')).toBeInTheDocument();
    expect(bridge.startBackgroundClone).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('app-content')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('desktop-onboarding-starter-0'));
    expect(screen.getByTestId('app-content')).toBeInTheDocument();
    expect(onStartChat).toHaveBeenCalledWith(
      'I just joined Platform Team. What does my team work on? Use plain language.',
    );
  });

  it('opens the app with no question after setup', async () => {
    const onStartChat = jest.fn();
    installBridge(makeState({ step: 'clone', clones: [] }));
    renderGate(onStartChat);

    fireEvent.click(await screen.findByTestId('desktop-onboarding-go-home'));
    expect(screen.getByTestId('app-content')).toBeInTheDocument();
    expect(onStartChat).not.toHaveBeenCalled();
  });

  it('shows the skip button only to a platform admin', async () => {
    const start = makeState({ step: 'select-team', teams: [OPEN_TEAM], repos: [], clones: [] });
    const bridge = installBridge({ ...start, isPlatformAdmin: true });
    renderGate();

    fireEvent.click(await screen.findByTestId('desktop-onboarding-admin-skip-btn'));
    expect(await screen.findByTestId('app-content')).toBeInTheDocument();
    expect(bridge.skipForAdmin).toHaveBeenCalledTimes(1);
  });

  it('shows a plain error and tries again', async () => {
    const bridge = installBridge(makeState());
    bridge.getOnboardingState.mockRejectedValueOnce(
      new Error("Error invoking remote method 'onboarding:getState': Error: Apex is not available."),
    );
    renderGate();

    expect(await screen.findByRole('alert')).toHaveTextContent(/^Apex is not available\.$/);
    fireEvent.click(screen.getByTestId('desktop-onboarding-retry-btn'));
    expect(await screen.findByTestId('app-content')).toBeInTheDocument();
  });
});
