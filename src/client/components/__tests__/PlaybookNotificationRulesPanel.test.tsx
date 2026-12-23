import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PlaybookNotificationRule } from '../../../shared/types/playbook';
import { PlaybookNotificationRulesPanel } from '../PlaybookNotificationRulesPanel';

const mockUseRules = jest.fn();
const mockUseSave = jest.fn();
const mockMutate = jest.fn();

jest.mock('../../hooks/usePlaybookCanvas', () => ({
  usePlaybookNotificationRules: (...args: unknown[]) => mockUseRules(...args),
  useSavePlaybookNotificationRules: (...args: unknown[]) => mockUseSave(...args),
}));

const SAVED_RULE: PlaybookNotificationRule = {
  id: 'rule-1',
  eventKind: 'run_failed',
  recipientKind: 'owner',
  recipientTarget: null,
  channels: ['in_app', 'teams'],
  enabled: true,
};

function saveState(overrides: Record<string, unknown> = {}) {
  return { mutate: mockMutate, isPending: false, isError: false, error: null, ...overrides };
}

function renderPanel(canManage = true) {
  return render(
    <PlaybookNotificationRulesPanel project="Apex" definitionId="def-1" canManage={canManage} />,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseRules.mockReturnValue({ isPending: false, isError: false, data: { rules: [SAVED_RULE] } });
  mockUseSave.mockReturnValue(saveState());
});

describe('PlaybookNotificationRulesPanel', () => {
  it('shows a loading note while the rules load', () => {
    mockUseRules.mockReturnValue({ isPending: true, isError: false, data: undefined });

    renderPanel();

    expect(screen.getByRole('status')).toHaveTextContent('Loading notification rules');
  });

  it('shows the load error message', () => {
    mockUseRules.mockReturnValue({
      isPending: false,
      isError: true,
      error: new Error('Playbook not found in this project.'),
    });

    renderPanel();

    expect(screen.getByRole('alert')).toHaveTextContent('Playbook not found in this project.');
  });

  it('shows the saved rule and keeps Save disabled until something changes', () => {
    renderPanel();

    const row = screen.getByTestId('playbook-notification-rules-row-0');
    expect(within(row).getByLabelText('Rule 1 event')).toHaveValue('run_failed');
    expect(within(row).getByLabelText('Rule 1 recipient')).toHaveValue('owner');
    expect(screen.getByTestId('playbook-notification-rules-save')).toBeDisabled();
  });

  it('asks for a recipient name before it saves a group rule with no name', () => {
    renderPanel();

    fireEvent.click(screen.getByTestId('playbook-notification-rules-add'));
    fireEvent.change(screen.getByLabelText('Rule 2 recipient'), { target: { value: 'project_group' } });
    fireEvent.click(screen.getByTestId('playbook-notification-rules-save'));

    expect(screen.getByTestId('playbook-notification-rules-error')).toHaveTextContent(
      'Rule 2 needs a name for its recipient.',
    );
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it('saves the whole list with the group name trimmed', () => {
    renderPanel();

    fireEvent.click(screen.getByTestId('playbook-notification-rules-add'));
    fireEvent.change(screen.getByLabelText('Rule 2 recipient'), { target: { value: 'project_group' } });
    fireEvent.change(screen.getByLabelText('Rule 2 recipient name'), { target: { value: '  QA  ' } });
    fireEvent.click(screen.getByTestId('playbook-notification-rules-save'));

    expect(mockMutate).toHaveBeenCalledTimes(1);
    expect(mockMutate.mock.calls[0][0]).toEqual([
      {
        eventKind: 'run_failed',
        recipientKind: 'owner',
        recipientTarget: null,
        channels: ['in_app', 'teams'],
        enabled: true,
      },
      {
        eventKind: 'run_failed',
        recipientKind: 'project_group',
        recipientTarget: 'QA',
        channels: ['in_app', 'teams'],
        enabled: true,
      },
    ]);
  });

  it('refuses to save a rule with no channel selected', () => {
    renderPanel();

    const row = screen.getByTestId('playbook-notification-rules-row-0');
    fireEvent.click(within(row).getByLabelText('In app'));
    fireEvent.click(within(row).getByLabelText('Teams'));
    fireEvent.click(screen.getByTestId('playbook-notification-rules-save'));

    expect(screen.getByTestId('playbook-notification-rules-error')).toHaveTextContent(
      'Rule 1 needs at least one channel.',
    );
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it('shows the server message when a save is refused', () => {
    mockUseSave.mockReturnValue(
      saveState({ isError: true, error: new Error('Rule 1 has an unknown eventKind.') }),
    );

    renderPanel();

    expect(screen.getByTestId('playbook-notification-rules-error')).toHaveTextContent(
      'Rule 1 has an unknown eventKind.',
    );
  });

  it('is read-only for someone who cannot author the Playbook', () => {
    renderPanel(false);

    expect(screen.queryByTestId('playbook-notification-rules-add')).toBeNull();
    expect(screen.queryByTestId('playbook-notification-rules-save')).toBeNull();
    expect(screen.getByLabelText('Rule 1 event')).toBeDisabled();
    expect(screen.queryByLabelText('Remove rule 1')).toBeNull();
  });
});
