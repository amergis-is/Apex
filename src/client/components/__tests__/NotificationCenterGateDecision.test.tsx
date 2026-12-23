/**
 * Part 4 item #4, bell path: Approve and Reject on an unread Playbook approval row.
 * The data hooks are mocked. The tests check which rows show buttons and what a press sends.
 */
import { render, screen, fireEvent } from '@testing-library/react';
import { NotificationCenter } from '../NotificationCenter';
import type { AppNotification } from '../../../shared/types/notification';

const mockMutate = jest.fn();
const mockDecrementUnread = jest.fn();
const mockDecision = {
  isPending: false,
  mutate: (...args: unknown[]) => mockMutate(...args),
};
let mockNotifications: AppNotification[] = [];

jest.mock('../../hooks/useNotifications', () => ({
  useNotifications: () => ({ data: mockNotifications, isLoading: false }),
  useMarkAsRead: () => ({ mutate: jest.fn() }),
  useMarkAllAsRead: () => ({ mutate: jest.fn() }),
  useDecideNotificationGate: () => mockDecision,
}));
jest.mock('../../contexts/NotificationContext', () => ({
  useNotificationContext: () => ({ decrementUnread: mockDecrementUnread, resetUnread: jest.fn() }),
}));
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => jest.fn(),
}));
jest.mock('../NotificationPreferences', () => ({
  NotificationPreferences: () => null,
}));

function approval(overrides: Partial<AppNotification> = {}): AppNotification {
  return {
    id: 'n-1',
    userId: 'approver-1',
    type: 'playbook-action',
    title: 'Approval needed: Release',
    body: 'Ship the fix?',
    link: '/playbooks/runs/run-1',
    read: false,
    createdAt: new Date().toISOString(),
    canDecideInline: true,
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockDecision.isPending = false;
  mockNotifications = [];
});

describe('NotificationCenter gate decisions', () => {
  it('shows Approve and Reject on an unread approval row', () => {
    mockNotifications = [approval()];
    render(<NotificationCenter onClose={jest.fn()} />);

    expect(screen.getByTestId('notification-item-approve-n-1')).toHaveTextContent('Approve');
    expect(screen.getByTestId('notification-item-reject-n-1')).toHaveTextContent('Reject');
  });

  it('hides the buttons on a row that is already read', () => {
    mockNotifications = [approval({ read: true })];
    render(<NotificationCenter onClose={jest.fn()} />);

    expect(screen.queryByTestId('notification-item-approve-n-1')).toBeNull();
  });

  it('hides the buttons on a row that is not an approval', () => {
    mockNotifications = [approval({ canDecideInline: undefined, type: 'playbook-update' })];
    render(<NotificationCenter onClose={jest.fn()} />);

    expect(screen.queryByTestId('notification-item-approve-n-1')).toBeNull();
    expect(screen.getByTestId('notification-item-n-1')).toBeInTheDocument();
  });

  it('sends the chosen decision for that row and drops one from the unread count on success', () => {
    mockNotifications = [approval()];
    mockMutate.mockImplementation((_vars: unknown, options?: { onSuccess?: () => void }) => {
      options?.onSuccess?.();
    });
    render(<NotificationCenter onClose={jest.fn()} />);

    fireEvent.click(screen.getByTestId('notification-item-reject-n-1'));

    expect(mockMutate).toHaveBeenCalledWith({ notificationId: 'n-1', decision: 'rejected' }, expect.any(Object));
    expect(mockDecrementUnread).toHaveBeenCalledTimes(1);
  });

  it('shows the server message on the row when the decision fails', () => {
    mockNotifications = [approval()];
    mockMutate.mockImplementation((_vars: unknown, options?: { onError?: (err: Error) => void }) => {
      options?.onError?.(new Error('Missing required permission: playbooks:run'));
    });
    render(<NotificationCenter onClose={jest.fn()} />);

    fireEvent.click(screen.getByTestId('notification-item-approve-n-1'));

    expect(screen.getByTestId('notification-item-decision-error-n-1')).toHaveTextContent(
      'Missing required permission: playbooks:run',
    );
    expect(mockDecrementUnread).not.toHaveBeenCalled();
  });

  it('disables both buttons while a decision is being sent', () => {
    mockNotifications = [approval()];
    mockDecision.isPending = true;
    render(<NotificationCenter onClose={jest.fn()} />);

    expect(screen.getByTestId('notification-item-approve-n-1')).toBeDisabled();
    expect(screen.getByTestId('notification-item-reject-n-1')).toBeDisabled();
  });
});
