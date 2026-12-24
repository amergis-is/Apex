import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RequestAccessFreeTextModal } from '../RequestAccessFreeTextModal';
import { useCreateProjectAccessRequests } from '../../hooks/usePlatformAdmin';

jest.mock('../../hooks/usePlatformAdmin', () => ({
  useCreateProjectAccessRequests: jest.fn(),
}));

const mockUseCreateProjectAccessRequests = useCreateProjectAccessRequests as jest.Mock;

describe('RequestAccessFreeTextModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync: jest.fn().mockResolvedValue([
        {
          id: 'req-1',
          userId: 'user-1',
          project: null,
          status: 'pending',
          requestedAt: '2026-12-18T12:00:00Z',
        },
      ]),
      isPending: false,
      error: null,
    });
  });

  it('renders header, question label, counter 0 / 500, and disabled Submit (VT-01)', () => {
    render(<RequestAccessFreeTextModal onClose={jest.fn()} onSent={jest.fn()} />);

    expect(screen.getByRole('dialog', { name: /request project access/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/what are you requesting access for\?/i)).toBeInTheDocument();
    expect(screen.getByTestId('project-request-access-counter')).toHaveTextContent('0 / 500');
    expect(screen.getByTestId('project-request-access-submit')).toBeDisabled();
  });

  it('disables Submit for whitespace-only input and enables for non-empty text (VT-02)', () => {
    render(<RequestAccessFreeTextModal onClose={jest.fn()} onSent={jest.fn()} />);

    const textarea = screen.getByTestId('project-request-access-reason');
    const submit = screen.getByTestId('project-request-access-submit');

    fireEvent.change(textarea, { target: { value: '   ' } });
    expect(submit).toBeDisabled();

    fireEvent.change(textarea, { target: { value: 'Need access' } });
    expect(submit).toBeEnabled();
  });

  it('accepts 500 characters, shows at-limit counter, and enforces maxLength 500 (VT-03)', () => {
    render(<RequestAccessFreeTextModal onClose={jest.fn()} onSent={jest.fn()} />);

    const textarea = screen.getByTestId('project-request-access-reason');
    const maxText = 'a'.repeat(500);
    fireEvent.change(textarea, { target: { value: maxText } });

    expect(textarea).toHaveAttribute('maxLength', '500');
    expect(screen.getByTestId('project-request-access-counter')).toHaveTextContent('500 / 500');
    expect(screen.getByTestId('project-request-access-submit')).toBeEnabled();
  });

  it('trims input on submit and calls onSent on success (VT-04)', async () => {
    const mutateAsync = jest.fn().mockResolvedValue([]);
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync,
      isPending: false,
      error: null,
    });
    const onSent = jest.fn();

    render(<RequestAccessFreeTextModal onClose={jest.fn()} onSent={onSent} />);

    fireEvent.change(screen.getByTestId('project-request-access-reason'), {
      target: { value: '  reason  ' },
    });
    fireEvent.click(screen.getByTestId('project-request-access-submit'));

    await waitFor(() => {
      expect(mutateAsync).toHaveBeenCalledWith({ reason: 'reason' });
      expect(onSent).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps text and shows role="alert" error on failure without calling onSent (VT-05)', async () => {
    const mutateAsync = jest.fn().mockRejectedValue(new Error('Server error'));
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync,
      isPending: false,
      error: null,
    });
    const onSent = jest.fn();

    render(<RequestAccessFreeTextModal onClose={jest.fn()} onSent={onSent} />);

    const textarea = screen.getByTestId('project-request-access-reason');
    fireEvent.change(textarea, { target: { value: 'Need access to MaxView' } });
    fireEvent.click(screen.getByTestId('project-request-access-submit'));

    const alert = await screen.findByTestId('project-request-access-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveTextContent('Your request was not sent. Please try again.');
    expect(textarea).toHaveValue('Need access to MaxView');
    expect(screen.getByTestId('project-request-access-submit')).toBeEnabled();
    expect(onSent).not.toHaveBeenCalled();
  });

  it('closes without sending when Cancel or X is clicked (VT-06)', () => {
    const mutateAsync = jest.fn();
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync,
      isPending: false,
      error: null,
    });
    const onClose = jest.fn();

    render(<RequestAccessFreeTextModal onClose={onClose} onSent={jest.fn()} />);

    fireEvent.change(screen.getByTestId('project-request-access-reason'), {
      target: { value: 'Draft reason' },
    });
    fireEvent.click(screen.getByTestId('project-request-access-cancel'));
    fireEvent.click(screen.getByTestId('project-request-access-close'));

    expect(onClose).toHaveBeenCalledTimes(2);
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it('links textarea aria-describedby to counter and closes on Escape when not pending (VT-18)', () => {
    const onClose = jest.fn();
    render(<RequestAccessFreeTextModal onClose={onClose} onSent={jest.fn()} />);

    const textarea = screen.getByTestId('project-request-access-reason');
    const counter = screen.getByTestId('project-request-access-counter');
    expect(textarea).toHaveAttribute('aria-describedby', counter.id);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables controls and shows sending state while request is pending', () => {
    mockUseCreateProjectAccessRequests.mockReturnValue({
      mutateAsync: jest.fn(),
      isPending: true,
      error: null,
    });

    render(<RequestAccessFreeTextModal onClose={jest.fn()} onSent={jest.fn()} />);

    expect(screen.getByText('Sending your request…')).toBeInTheDocument();
    expect(screen.getByTestId('project-request-access-reason')).toBeDisabled();
    expect(screen.getByTestId('project-request-access-cancel')).toBeDisabled();
    expect(screen.getByTestId('project-request-access-close')).toBeDisabled();
    expect(screen.getByTestId('project-request-access-submit')).toHaveTextContent('Submitting…');
    expect(screen.getByTestId('project-request-access-submit')).toBeDisabled();
  });
});
