import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DesktopOnboardingStatus } from '../DesktopOnboarding';
import type {
  DesktopCloneProgressEvent,
  DesktopOnboardingState,
  DesktopWorkspaceUpdateStatus,
} from '../../utils/desktopHomeChatBridge';

const USER = {
  id: 'u1',
  displayName: 'Demo User',
  email: 'demo@example.com',
  orgName: 'Amergis',
  authMode: 'demo' as const,
};
const TEAMS = [
  { id: 't1', name: 'Platform Team', projectId: 'p1', projectName: 'Apex', description: 'Platform' },
];
const REPO = { id: 'r1', name: 'ai-pilot', projectId: 'p1', defaultBranch: 'main' };
const CLONE = { repoId: 'r1', localPath: '/tmp/ApexRepos/Apex/ai-pilot', status: 'demo' as const };

function makeState(overrides: Partial<DesktopOnboardingState> = {}): DesktopOnboardingState {
  return {
    step: 'complete',
    user: USER,
    team: TEAMS[0],
    repos: [REPO],
    clones: [CLONE],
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
    signInDemo: jest.fn(async () => state),
    listTeams: jest.fn(async () => TEAMS),
    selectTeam: jest.fn(async () => {
      state = { ...state, step: 'clone', team: TEAMS[0], repos: [REPO], clones: [] };
      return state;
    }),
    cloneSelectedRepos: jest.fn(async () => state),
    cancelClone: jest.fn(async () => state),
    pickCloneParentDir: jest.fn(async () => null),
    subscribeCloneProgress: jest.fn(
      (_onEvent: (event: DesktopCloneProgressEvent) => void) => () => {},
    ),
    resetOnboarding: jest.fn(async () => {
      state = makeState({ step: 'sign-in', user: null, team: null, repos: [], clones: [] });
      return state;
    }),
    startBackgroundClone: jest.fn(async () => {
      state = { ...state, step: 'complete', clones: [CLONE] };
      return state;
    }),
    startWorkspaceSetup: jest.fn(async () => {
      state = { ...state, step: 'clone', skippedForAdmin: false, team: TEAMS[0], repos: [REPO], clones: [] };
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
  it('shows the app right away and starts the background clone on its own', async () => {
    const bridge = installBridge(
      makeState({ step: 'clone', clones: [] }),
    );
    renderStatus();

    expect(await screen.findByTestId('app-content')).toBeInTheDocument();
    await waitFor(() => {
      expect(bridge.startBackgroundClone).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getByTestId('desktop-workspace-button')).toHaveTextContent('Files saved');
    });
  });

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

  it('opens the panel to ask for a team when more than one team exists', async () => {
    const bridge = installBridge(
      makeState({ step: 'select-team', team: null, repos: [], clones: [] }),
    );
    renderStatus();

    expect(await screen.findByTestId('app-content')).toBeInTheDocument();
    expect(await screen.findByTestId('desktop-workspace-panel')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('desktop-workspace-team-t1'));
    expect(bridge.selectTeam).toHaveBeenCalledWith('t1');
  });

  it('lets a platform admin start workspace setup from the panel', async () => {
    const bridge = installBridge(
      makeState({
        step: 'complete',
        skippedForAdmin: true,
        team: null,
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
