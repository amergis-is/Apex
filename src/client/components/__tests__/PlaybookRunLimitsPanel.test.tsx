import { fireEvent, render, screen } from '@testing-library/react';
import type { PlaybookRunLimitsView } from '../../../shared/types/playbook';
import { PlaybookRunLimitsPanel } from '../PlaybookRunLimitsPanel';

const mockUseLimits = jest.fn();
const mockUseSave = jest.fn();
const mockMutate = jest.fn();

jest.mock('../../hooks/usePlaybookCanvas', () => ({
  usePlaybookRunLimits: (...args: unknown[]) => mockUseLimits(...args),
  useSavePlaybookRunLimits: (...args: unknown[]) => mockUseSave(...args),
}));

const VIEW: PlaybookRunLimitsView = {
  project: 'Apex',
  limits: { maxActiveExecutionRuns: 30, maxHumanWaitingRuns: 100, maxQueuedRuns: 50 },
  defaults: { maxActiveExecutionRuns: 20, maxHumanWaitingRuns: 100, maxQueuedRuns: 50 },
  overridden: true,
  usage: { transitioning: 2, aiParked: 3, humanParked: 4, queued: 1 },
  updatedBy: 'admin-1',
  updatedAt: '2026-12-09T10:00:00.000Z',
};

function saveState(overrides: Record<string, unknown> = {}) {
  return { mutate: mockMutate, isPending: false, isError: false, error: null, ...overrides };
}

function renderPanel(canManage = true) {
  return render(<PlaybookRunLimitsPanel project="Apex" canManage={canManage} />);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseLimits.mockReturnValue({ isPending: false, isError: false, data: VIEW });
  mockUseSave.mockReturnValue(saveState());
});

describe('PlaybookRunLimitsPanel', () => {
  it('shows a loading note while the limits load', () => {
    mockUseLimits.mockReturnValue({ isPending: true, isError: false, data: undefined });

    renderPanel();

    expect(screen.getByRole('status')).toHaveTextContent('Loading limits');
  });

  it('shows the saved values, the built-in values, and current usage', () => {
    renderPanel();

    expect(screen.getByTestId('playbook-run-limits-maxActiveExecutionRuns')).toHaveValue(30);
    expect(screen.getByTestId('playbook-run-limits-usage')).toHaveTextContent('Running 2');
    expect(screen.getByTestId('playbook-run-limits-usage')).toHaveTextContent('Queued 1');
    expect(screen.getByText(/Built-in: 20/)).toBeInTheDocument();
  });

  it('saves the numbers as whole values', () => {
    renderPanel();

    fireEvent.change(screen.getByTestId('playbook-run-limits-maxQueuedRuns'), { target: { value: '75' } });
    fireEvent.click(screen.getByTestId('playbook-run-limits-save'));

    expect(mockMutate).toHaveBeenCalledWith(
      { maxActiveExecutionRuns: 30, maxHumanWaitingRuns: 100, maxQueuedRuns: 75 },
      expect.any(Object),
    );
  });

  it('refuses a value outside its range without saving', () => {
    renderPanel();

    fireEvent.change(screen.getByTestId('playbook-run-limits-maxHumanWaitingRuns'), { target: { value: '4' } });
    fireEvent.click(screen.getByTestId('playbook-run-limits-save'));

    expect(mockMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('playbook-run-limits-error')).toHaveTextContent(
      'Runs waiting on people must be a whole number from 5 to 500.',
    );
  });

  it('refuses a blank or fractional value without saving', () => {
    renderPanel();

    fireEvent.change(screen.getByTestId('playbook-run-limits-maxActiveExecutionRuns'), { target: { value: '2.5' } });
    fireEvent.click(screen.getByTestId('playbook-run-limits-save'));

    expect(mockMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId('playbook-run-limits-error')).toHaveTextContent('whole number');
  });

  it('is read-only without the admin permission', () => {
    renderPanel(false);

    expect(screen.getByTestId('playbook-run-limits-maxActiveExecutionRuns')).toBeDisabled();
    expect(screen.queryByTestId('playbook-run-limits-save')).not.toBeInTheDocument();
  });
});
