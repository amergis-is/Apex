import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ProjectSelector } from '../ProjectSelector';
import { useProjects } from '../../hooks/useProjects';
import { useUserFeatureFlag } from '../../hooks/useFeatureFlags';
import {
  useCreateProjectAccessRequests,
  useMyProjectAccessRequests,
  useRequestableProjectCatalog,
} from '../../hooks/usePlatformAdmin';

jest.mock('../../hooks/useProjects', () => ({
  useProjects: jest.fn(),
}));

jest.mock('../../hooks/useFeatureFlags', () => ({
  useUserFeatureFlag: jest.fn(),
}));

jest.mock('../UserMenu', () => ({
  UserMenu: () => <div data-testid="user-menu" />,
}));

jest.mock('../../hooks/usePlatformAdmin', () => ({
  useCreateProjectAccessRequests: jest.fn(),
  useMyProjectAccessRequests: jest.fn(),
  useRequestableProjectCatalog: jest.fn(),
}));

const mockUseUserFeatureFlag = useUserFeatureFlag as jest.Mock;
const mockUseCreateProjectAccessRequests = useCreateProjectAccessRequests as jest.Mock;
const mockUseMyProjectAccessRequests = useMyProjectAccessRequests as jest.Mock;
const mockUseRequestableProjectCatalog = useRequestableProjectCatalog as jest.Mock;

describe('ProjectSelector platform admin action', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseUserFeatureFlag.mockReturnValue({ enabled: false, isLoading: false });
    (useProjects as jest.Mock).mockReturnValue({
      data: [{ id: 'project-1', name: 'MaxView', description: 'Delivery planning' }],
      isLoading: false,
      isError: false,
    });
    mockUseRequestableProjectCatalog.mockReturnValue({
      data: [
        { id: 'project-2', name: 'MatterWorx', description: 'Delivery planning' },
        { id: 'project-3', name: 'Apex', description: 'Non-ADO project' },
      ],
      isLoading: false,
      isError: false,
      error: null,
    });
    mockUseMyProjectAccessRequests.mockReturnValue({
      data: [],
      isLoading: false,
    });
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync: jest.fn().mockResolvedValue([
        {
          id: 'request-1',
          userId: 'user-1',
          project: 'MatterWorx',
          status: 'pending',
          requestedAt: '2026-06-12T12:00:00Z',
        },
      ]),
      isPending: false,
      error: null,
    });
  });

  it('shows the Platform Admin action for super admins', () => {
    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin
        onSelect={jest.fn()}
        onOpenPlatformAdmin={jest.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /platform admin/i })).toBeInTheDocument();
  });

  it('hides the Platform Admin action for regular users', () => {
    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin={false}
        onSelect={jest.fn()}
        onOpenPlatformAdmin={jest.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /platform admin/i })).not.toBeInTheDocument();
  });

  it('shows Request Access for regular users and submits selected projects', async () => {
    const createRequests = jest.fn().mockResolvedValue([
      {
        id: 'request-1',
        userId: 'user-1',
        project: 'MatterWorx',
        status: 'pending',
        requestedAt: '2026-06-12T12:00:00Z',
      },
    ]);
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync: createRequests,
      isPending: false,
      error: null,
    });

    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin={false}
        onSelect={jest.fn()}
        onOpenPlatformAdmin={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /request access/i }));
    expect(screen.getByRole('dialog', { name: /request project access/i })).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(/matterworx/i));
    fireEvent.click(screen.getByRole('button', { name: /submit request/i }));

    await waitFor(() => {
      expect(createRequests).toHaveBeenCalledWith({ projects: ['MatterWorx'] });
    });
    expect(await screen.findByText(/requested access to 1 project/i)).toBeInTheDocument();
  });

  it('hides Request Access for platform admins', () => {
    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin
        onSelect={jest.fn()}
        onOpenPlatformAdmin={jest.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /request access/i })).not.toBeInTheDocument();
  });

  it('calls the platform admin navigation handler when clicked', () => {
    const onOpenPlatformAdmin = jest.fn();
    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin
        onSelect={jest.fn()}
        onOpenPlatformAdmin={onOpenPlatformAdmin}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /platform admin/i }));

    expect(onOpenPlatformAdmin).toHaveBeenCalledTimes(1);
  });

  it('shows the free-text modal without legacy chips or checklist when flag is on (VT-01, VT-07)', () => {
    mockUseUserFeatureFlag.mockReturnValue({ enabled: true, isLoading: false });
    mockUseMyProjectAccessRequests.mockReturnValue({
      data: [
        {
          id: 'req-free-1',
          userId: 'user-1',
          project: null,
          status: 'pending',
          requestedAt: '2026-12-18T12:00:00Z',
        },
      ],
      isLoading: false,
    });

    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin={false}
        onSelect={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('project-selector-request-access'));

    expect(screen.getByRole('dialog', { name: /request project access/i })).toBeInTheDocument();
    expect(screen.getByTestId('project-request-access-reason')).toHaveValue('');
    expect(screen.queryByText(/pending requests/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('project-request-access-project-2')).not.toBeInTheDocument();
  });

  it('shows a loading row while the feature flag query is pending (VT-15)', () => {
    mockUseUserFeatureFlag.mockReturnValue({ enabled: false, isLoading: true });

    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin={false}
        onSelect={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('project-selector-request-access'));

    expect(screen.getByText(/loading/i)).toBeInTheDocument();
    expect(screen.queryByTestId('project-request-access-reason')).not.toBeInTheDocument();
    expect(screen.queryByTestId('project-request-access-project-2')).not.toBeInTheDocument();
  });

  it('supports sending multiple free-text requests, identical text, and banner dismiss/reset (VT-08, VT-09, VT-10, VT-20)', async () => {
    mockUseUserFeatureFlag.mockReturnValue({ enabled: true, isLoading: false });
    const mutateAsync = jest
      .fn()
      .mockResolvedValueOnce([
        { id: 'req-1', userId: 'user-1', project: null, status: 'pending', requestedAt: '2026-12-18T12:00:00Z' },
      ])
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValueOnce([
        { id: 'req-2', userId: 'user-1', project: null, status: 'pending', requestedAt: '2026-12-18T12:01:00Z' },
      ]);
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync,
      isPending: false,
      error: null,
    });

    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin={false}
        onSelect={jest.fn()}
      />,
    );

    // First request succeeds
    fireEvent.click(screen.getByTestId('project-selector-request-access'));
    fireEvent.change(screen.getByTestId('project-request-access-reason'), {
      target: { value: 'Need access to MaxView' },
    });
    fireEvent.click(screen.getByTestId('project-request-access-submit'));

    const banner = await screen.findByTestId('project-request-access-success');
    expect(banner).toHaveAttribute('role', 'status');
    expect(banner).toHaveTextContent('Your request was sent.');
    expect(screen.queryByTestId('project-request-access-dialog')).not.toBeInTheDocument();

    // Dismiss banner
    fireEvent.click(screen.getByTestId('project-request-access-success-dismiss'));
    expect(screen.queryByTestId('project-request-access-success')).not.toBeInTheDocument();

    // Second request fails — text kept, first call unchanged
    fireEvent.click(screen.getByTestId('project-selector-request-access'));
    expect(screen.getByTestId('project-request-access-reason')).toHaveValue('');
    fireEvent.change(screen.getByTestId('project-request-access-reason'), {
      target: { value: 'Need access to MaxView' },
    });
    fireEvent.click(screen.getByTestId('project-request-access-submit'));

    const alert = await screen.findByTestId('project-request-access-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('project-request-access-reason')).toHaveValue('Need access to MaxView');

    // Retry with identical text succeeds
    fireEvent.click(screen.getByTestId('project-request-access-submit'));
    expect(await screen.findByTestId('project-request-access-success')).toBeInTheDocument();

    expect(mutateAsync).toHaveBeenCalledTimes(3);
    expect(mutateAsync).toHaveBeenNthCalledWith(1, { reason: 'Need access to MaxView' });
    expect(mutateAsync).toHaveBeenNthCalledWith(3, { reason: 'Need access to MaxView' });

    // Reopening clears banner
    fireEvent.click(screen.getByTestId('project-selector-request-access'));
    expect(screen.queryByTestId('project-request-access-success')).not.toBeInTheDocument();
  });

  it('filters out null-project free-text pendings from legacy pending chips when flag is off (VT-13, VT-14)', () => {
    mockUseUserFeatureFlag.mockReturnValue({ enabled: false, isLoading: false });
    mockUseMyProjectAccessRequests.mockReturnValue({
      data: [
        { id: 'req-free-1', userId: 'user-1', project: null, status: 'pending', requestedAt: '2026-12-18T12:00:00Z' },
        { id: 'req-legacy-1', userId: 'user-1', project: 'LegacyProj', status: 'pending', requestedAt: '2026-12-18T12:00:00Z' },
      ],
      isLoading: false,
    });

    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin={false}
        onSelect={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('project-selector-request-access'));

    expect(screen.getByText('Pending requests')).toBeInTheDocument();
    expect(screen.getByText('LegacyProj')).toBeInTheDocument();
    expect(screen.getByLabelText(/matterworx/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/apex/i)).toBeInTheDocument();
  });

  it('shows existing error behavior in the old checklist box when flag is off (VT-12)', () => {
    mockUseUserFeatureFlag.mockReturnValue({ enabled: false, isLoading: false });
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync: jest.fn(),
      isPending: false,
      error: new Error('Request failed'),
    });

    render(
      <ProjectSelector
        selectedProject="MaxView"
        isSuperAdmin={false}
        onSelect={jest.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('project-selector-request-access'));
    expect(screen.getByText('Request failed')).toBeInTheDocument();
  });
});
