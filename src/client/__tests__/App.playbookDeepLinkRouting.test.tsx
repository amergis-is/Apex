import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import App from '../App';
import { useAppShell } from '../hooks/useAppShell';
import { useProjectMenuConfig } from '../hooks/useProjectMenuConfig';
import { useChatThread, useSkillRepos, useStartChat } from '../hooks/useChatThreads';
import { useFeatureFlags } from '../hooks/useFeatureFlags';

jest.mock('../hooks/useAppShell', () => ({
  useAppShell: jest.fn(),
}));

jest.mock('../hooks/useProjectMenuConfig', () => ({
  useProjectMenuConfig: jest.fn(),
}));

jest.mock('../hooks/useChatThreads', () => ({
  useChatThread: jest.fn(),
  useSkillRepos: jest.fn(),
  useStartChat: jest.fn(),
}));

jest.mock('../hooks/useFeatureFlags', () => ({
  useFeatureFlags: jest.fn(),
  useFeatureFlag: jest.fn().mockReturnValue(false),
}));

jest.mock('../components/BetaAnnouncementModal', () => ({
  BetaAnnouncementModal: () => null,
}));

jest.mock('../components/GuidedWalkthroughHost', () => ({
  GuidedWalkthroughHost: () => null,
}));

jest.mock('../components/ViewSkeleton', () => ({
  ViewSkeleton: () => <div data-testid="view-skeleton">Loading view</div>,
}));

jest.mock('../hooks/useProjectRepoConfigs', () => ({
  useProjectRepoConfigs: jest.fn().mockReturnValue({ data: [], isLoading: false, isFetched: true, isError: false }),
}));

jest.mock('../hooks/useProjectSkillConfig', () => ({
  useProjectSkillConfig: jest.fn().mockReturnValue({ data: null }),
}));

jest.mock('../hooks/useUiLab', () => ({
  useUiLabSharedDesigns: jest.fn().mockReturnValue({ data: [], isLoading: false }),
}));

jest.mock('../hooks/useDocumentDeepLinkProject', () => ({
  useDocumentDeepLinkProject: () => ({
    link: null,
    project: undefined,
    pending: false,
    failed: false,
  }),
}));

jest.mock('../hooks/useProjects', () => ({
  useProjects: jest.fn().mockReturnValue({
    data: [{ id: '1', name: 'MaxView', description: '' }],
    isLoading: false,
  }),
}));

jest.mock('../components/AppHeader', () => ({
  AppHeader: () => <div data-testid="app-header" />,
}));

jest.mock('../components/AgentHome', () => ({
  AgentHome: () => <div data-testid="agent-home">Agent Home Content</div>,
}));

jest.mock('../components/ChatAgentPanel', () => ({
  ChatAgentPanel: () => null,
}));

jest.mock('../components/Changelog', () => ({
  Changelog: () => null,
}));

jest.mock('../components/AdminRoles', () => ({
  AdminRoles: () => <div>Roles Admin Content</div>,
}));

jest.mock('../components/AdminUsers', () => ({
  AdminUsers: () => <div>Users Admin Content</div>,
}));

jest.mock('../components/AdminGroups', () => ({
  AdminGroups: () => <div>Groups Admin Content</div>,
}));

jest.mock('../components/AdminProjectSettings', () => ({
  AdminProjectSettings: () => <div>Project Settings Admin Content</div>,
}));

jest.mock('../components/AdminMenuSettings', () => ({
  AdminMenuSettings: () => <div>Menu Visibility Admin Content</div>,
}));

jest.mock('../components/PlaybookRunConsolePage', () => ({
  __esModule: true,
  default: () => <div data-testid="playbook-run-console">Run console</div>,
}));

jest.mock('../components/PlaybookCanvasPage', () => ({
  __esModule: true,
  default: () => <div data-testid="playbook-canvas-page">Canvas</div>,
}));

jest.mock('../components/PlaybookStatusView', () => ({
  __esModule: true,
  default: () => <div data-testid="playbook-status-view">Status hub</div>,
}));

jest.mock('../components/PlaybooksManagePage', () => ({
  __esModule: true,
  default: () => <div data-testid="playbooks-manage-page">Manage</div>,
}));

jest.mock('../components/PlaybookDashboardPage', () => ({
  __esModule: true,
  default: () => <div data-testid="playbook-dashboard-page">Dashboard</div>,
}));

jest.mock('../components/PlaybookEditPage', () => ({
  __esModule: true,
  default: () => <div data-testid="playbook-edit-page">Edit</div>,
}));

jest.mock('../components/ProjectSkillLibraryPage', () => ({
  __esModule: true,
  default: () => <div data-testid="project-skill-library-page">Skill library</div>,
}));

jest.mock('react-dnd', () => ({
  DndProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('react-dnd-html5-backend', () => ({
  HTML5Backend: {},
}));

const mockedUseFeatureFlags = useFeatureFlags as jest.MockedFunction<typeof useFeatureFlags>;

const PLAYBOOK_VIEW_KEYS = ['playbooks:view'] as const;
const SKILL_LIBRARY_KEYS = ['skills:view'] as const;

function makeAppShell(overrides: Record<string, unknown> = {}) {
  const playbooksAuthorized = overrides.playbooksAuthorized !== false;
  const skillLibraryAuthorized = overrides.skillLibraryAuthorized === true;
  const permissionsLoaded = overrides.permissionsLoaded ?? true;
  const canOverride = overrides.can as ((key: string) => boolean) | undefined;

  const defaultCan = (key: string) => {
    if (canOverride) return canOverride(key);
    if (!permissionsLoaded) return false;
    if (PLAYBOOK_VIEW_KEYS.includes(key as (typeof PLAYBOOK_VIEW_KEYS)[number])) {
      return playbooksAuthorized;
    }
    if (SKILL_LIBRARY_KEYS.includes(key as (typeof SKILL_LIBRARY_KEYS)[number])) {
      return skillLibraryAuthorized;
    }
    return false;
  };

  const { playbooksAuthorized: _pa, skillLibraryAuthorized: _sla, can: _can, ...shellRest } = overrides;

  return {
    isAuthenticated: true,
    authenticatedUser: { name: 'Test User', email: 'test@example.com' },
    can: defaultCan,
    isInAnyGroup: () => false,
    userId: 'user-1',
    isSuperAdmin: false,
    isAdmin: false,
    groups: [],
    permissionsLoaded,
    workItems: [],
    error: null,
    isLoading: false,
    isSaving: false,
    selectedItem: null,
    setSelectedItem: jest.fn(),
    theme: 'light' as const,
    setThemeMode: jest.fn(),
    showChangelog: false,
    setShowChangelog: jest.fn(),
    hasUnreadChangelog: false,
    showChangelogOnLogin: false,
    handleMarkChangelogAsRead: jest.fn(),
    handleDismissWhatsNewBanner: jest.fn(),
    handleToggleShowChangelogOnLogin: jest.fn(),
    whatsNewLastSeenVersion: null,
    whatsNewManualUnavailable: false,
    whatsNewCurrentVersion: '1.0.0',
    whatsNewAutomaticOverlaySettled: true,
    whatsNewBlocksAutomaticWalkthrough: false,
    betaAnnouncementDismissed: false,
    handleDismissBetaAnnouncement: jest.fn(),
    handleLogout: jest.fn(),
    selectedProject: 'MaxView',
    selectedAreaPath: 'MaxView',
    availableProjects: ['MaxView'],
    changeProject: jest.fn(),
    changeAreaPath: jest.fn(),
    changeSkillSettings: jest.fn(),
    scheduledItems: [],
    unscheduledItems: [],
    pendingDueDateChange: null,
    handleDueDateChange: jest.fn(),
    handleConfirmDueDateChange: jest.fn(),
    handleCancelDueDateChange: jest.fn(),
    handleFieldUpdate: jest.fn(),
    selectedSkillSettingsId: null,
    ...shellRest,
  };
}

function setupPlaybooksMenu(overrides: { enabledViews?: string[]; isLoading?: boolean } = {}) {
  (useProjectMenuConfig as jest.Mock).mockReturnValue({
    enabledViews: overrides.enabledViews ?? ['playbooks'],
    isLoading: overrides.isLoading ?? false,
  });
}

function setupSettledFlags() {
  mockedUseFeatureFlags.mockReturnValue({
    flags: { 'agent-home': true },
    isLoading: false,
    data: { flags: { 'agent-home': true } },
    isError: false,
    error: null,
    isPending: false,
    isSuccess: true,
    status: 'success',
    fetchStatus: 'idle',
    isFetching: false,
    isFetched: true,
    isRefetching: false,
    isStale: false,
    isPlaceholderData: false,
    dataUpdatedAt: 0,
    errorUpdatedAt: 0,
    failureCount: 0,
    failureReason: null,
    refetch: jest.fn(),
    isLoadingError: false,
    isRefetchError: false,
  } as any);
}

function setupChatMocks() {
  (useChatThread as jest.Mock).mockReturnValue({ data: null });
  (useSkillRepos as jest.Mock).mockReturnValue({ data: [], isLoading: false });
  (useStartChat as jest.Mock).mockReturnValue({
    mutateAsync: jest.fn(),
    isPending: false,
  });
}

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname}{location.search}
    </output>
  );
}

function renderAppAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  setupChatMocks();
  setupSettledFlags();
  setupPlaybooksMenu();
});

describe('App — Playbook deep links while permissions are unresolved', () => {
  it('shows a skeleton instead of route-not-found for run URLs until permissions load', async () => {
    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: false, playbooksAuthorized: true }),
    );

    const view = renderAppAt('/playbooks/runs/run-abc');

    expect(screen.getByTestId('view-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();
    expect(screen.queryByTestId('playbook-run-console')).not.toBeInTheDocument();

    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: true, playbooksAuthorized: true }),
    );
    view.rerender(
      <MemoryRouter initialEntries={['/playbooks/runs/run-abc']}>
        <App />
        <LocationProbe />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('playbook-run-console')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();
    expect(screen.queryByTestId('view-skeleton')).not.toBeInTheDocument();
  });

  it('shows a skeleton instead of route-not-found for definition URLs until permissions load', async () => {
    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: false, playbooksAuthorized: true }),
    );

    const view = renderAppAt('/playbooks/definitions/def-xyz');

    expect(screen.getByTestId('view-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();

    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: true, playbooksAuthorized: true }),
    );
    view.rerender(
      <MemoryRouter initialEntries={['/playbooks/definitions/def-xyz']}>
        <App />
        <LocationProbe />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('playbook-canvas-page')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();
  });

  it('keeps hub query deep links on the skeleton while permissions load', async () => {
    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: false, playbooksAuthorized: true }),
    );

    const view = renderAppAt('/playbooks?run=run-123');

    expect(screen.getByTestId('view-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();

    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: true, playbooksAuthorized: true }),
    );
    view.rerender(
      <MemoryRouter initialEntries={['/playbooks?run=run-123']}>
        <App />
        <LocationProbe />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('playbook-status-view')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();
  });

  it('shows skeleton when menu is ready but permissions are still loading', () => {
    setupPlaybooksMenu({ enabledViews: ['playbooks'], isLoading: false });
    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: false, playbooksAuthorized: true }),
    );

    renderAppAt('/playbooks/runs/run-menu-ready');

    expect(screen.getByTestId('view-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();
  });

  it('shows skeleton for Skill Library until permissions resolve, then the library page', async () => {
    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({
        permissionsLoaded: false,
        playbooksAuthorized: false,
        skillLibraryAuthorized: true,
      }),
    );

    const view = renderAppAt('/skill-library');

    expect(screen.getByTestId('view-skeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();

    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({
        permissionsLoaded: true,
        playbooksAuthorized: false,
        skillLibraryAuthorized: true,
      }),
    );
    view.rerender(
      <MemoryRouter initialEntries={['/skill-library']}>
        <App />
        <LocationProbe />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('project-skill-library-page')).toBeInTheDocument();
    expect(screen.queryByTestId('route-not-found')).not.toBeInTheDocument();
  });
});

describe('App — Playbook deep links after permissions load', () => {
  it('shows route-not-found when playbooks:view is denied after load', () => {
    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: true, playbooksAuthorized: false }),
    );

    renderAppAt('/playbooks/runs/run-denied');

    expect(screen.getByTestId('route-not-found')).toBeInTheDocument();
    expect(screen.getByTestId('route-not-found-home-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('view-skeleton')).not.toBeInTheDocument();
  });

  it('shows route-not-found when playbooks is not in enabled menu views after load', () => {
    setupPlaybooksMenu({ enabledViews: [], isLoading: false });
    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: true, playbooksAuthorized: true }),
    );

    renderAppAt('/playbooks/definitions/def-denied');

    expect(screen.getByTestId('route-not-found')).toBeInTheDocument();
    expect(screen.queryByTestId('view-skeleton')).not.toBeInTheDocument();
  });

  it('exposes accessible not-found markup for true denial', () => {
    (useAppShell as jest.Mock).mockReturnValue(
      makeAppShell({ permissionsLoaded: true, playbooksAuthorized: false }),
    );

    renderAppAt('/playbooks?filter=assigned-to-me');

    const notFound = screen.getByTestId('route-not-found');
    expect(notFound).toHaveAttribute('role', 'status');
    expect(notFound).toHaveAttribute('aria-live', 'polite');
  });
});