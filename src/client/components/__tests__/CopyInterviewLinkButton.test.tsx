import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CopyInterviewLinkButton } from '../CopyInterviewLinkButton';
import { NotificationProvider, useNotificationContext } from '../../contexts/NotificationContext';

const playGenerationSoundMock = jest.fn();

jest.mock('../../hooks/useGenerationSoundSettings', () => ({
  useGenerationSoundSettings: () => ({
    data: { generationSoundEnabled: false, generationSoundId: 'chime' },
  }),
}));

jest.mock('../../utils/generationSound', () => ({
  playGenerationSound: (soundId: string) => playGenerationSoundMock(soundId),
}));

class MockEventSource {
  static instances: MockEventSource[] = [];
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onopen: ((ev: Event) => void) | null = null;
  constructor(public url: string) {
    MockEventSource.instances.push(this);
  }
  close() {}
}

function ToastProbe() {
  const { toasts, unreadCount } = useNotificationContext();
  return (
    <div>
      <span {...{ 'data-testid': 'toast-count' }}>{toasts.length}</span>
      <span {...{ 'data-testid': 'unread-count' }}>{unreadCount}</span>
      <ul>
        {toasts.map((toast) => (
          <li key={toast.id}>{toast.title}</li>
        ))}
      </ul>
    </div>
  );
}

function renderButton(interviewId = 'abc') {
  return render(
    <NotificationProvider>
      <CopyInterviewLinkButton interviewId={interviewId} />
      <ToastProbe />
    </NotificationProvider>,
  );
}

function toastTitles(): string[] {
  return screen.getAllByRole('listitem').map((item) => item.textContent ?? '');
}

describe('CopyInterviewLinkButton', () => {
  const writeText = jest.fn<Promise<void>, [string]>();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    MockEventSource.instances = [];
    Object.defineProperty(globalThis, 'EventSource', {
      writable: true,
      configurable: true,
      value: MockEventSource,
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ count: 4 }),
    }) as unknown as typeof fetch;
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('PBI-001 AC-0 VT-02 copies the direct link and shows Link copied', async () => {
    renderButton('abc');
    fireEvent.click(screen.getByTestId('copy-interview-link-btn'));

    const link = `${window.location.origin}/backlog/interview/abc`;
    await waitFor(() => {
      expect(screen.getByText('Link copied')).toBeInTheDocument();
    });
    expect(writeText).toHaveBeenCalledWith(link);
    expect(screen.getByTestId('copy-interview-link-btn')).toBeEnabled();
    expect(screen.getByTestId('unread-count')).toHaveTextContent('4');
  });

  it('PBI-001 AC-1 VT-03 shows the failure toast when the browser blocks the copy', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    renderButton('abc');
    fireEvent.click(screen.getByTestId('copy-interview-link-btn'));

    await waitFor(() => {
      expect(screen.getByText('Could not copy link — try again')).toBeInTheDocument();
    });
    expect(screen.queryByText('Link copied')).not.toBeInTheDocument();
    expect(screen.getByTestId('copy-interview-link-btn')).toBeEnabled();
  });

  it('PBI-001 AC-2 VT-04 stacks at most 3 toasts and copies the same link each time', async () => {
    renderButton('abc');
    const button = screen.getByTestId('copy-interview-link-btn');
    for (let i = 0; i < 6; i += 1) {
      fireEvent.click(button);
    }

    await waitFor(() => {
      expect(screen.getByTestId('toast-count')).toHaveTextContent('3');
    });
    expect(writeText).toHaveBeenCalledTimes(6);
    const link = `${window.location.origin}/backlog/interview/abc`;
    for (const call of writeText.mock.calls) {
      expect(call[0]).toBe(link);
    }
    expect(toastTitles()).toEqual(['Link copied', 'Link copied', 'Link copied']);
  });

  it('PBI-002 AC-0 VT-06 copies the link on a retry after a failed copy', async () => {
    writeText
      .mockRejectedValueOnce(new Error('denied'))
      .mockResolvedValueOnce(undefined);
    renderButton('abc');
    const button = screen.getByTestId('copy-interview-link-btn');

    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.getByText('Could not copy link — try again')).toBeInTheDocument();
    });

    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.getByText('Link copied')).toBeInTheDocument();
    });
    expect(button).toBeEnabled();
  });

  it('PBI-002 AC-1 VT-07 shows a failure toast when the copy does not finish and keeps the button enabled', async () => {
    jest.useFakeTimers();
    writeText.mockImplementation(() => new Promise(() => {}));
    renderButton('abc');

    fireEvent.click(screen.getByTestId('copy-interview-link-btn'));
    await act(async () => {
      jest.advanceTimersByTime(3000);
    });

    expect(screen.getByText('Could not copy link — try again')).toBeInTheDocument();
    expect(screen.queryByText('Link copied')).not.toBeInTheDocument();
    expect(screen.getByTestId('copy-interview-link-btn')).toBeEnabled();
  });

  it('PBI-002 AC-2 shows the failure toast when clipboard access is missing', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    renderButton('abc');
    fireEvent.click(screen.getByTestId('copy-interview-link-btn'));

    await waitFor(() => {
      expect(screen.getByText('Could not copy link — try again')).toBeInTheDocument();
    });
    expect(screen.queryByText('Link copied')).not.toBeInTheDocument();
  });

  it('PBI-002 AC-3 VT-08 keeps Interview content out of the failure toast', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    renderButton('interview-secret-id');
    fireEvent.click(screen.getByTestId('copy-interview-link-btn'));

    await waitFor(() => {
      expect(screen.getByText('Could not copy link — try again')).toBeInTheDocument();
    });
    expect(screen.queryByText('Link copied')).not.toBeInTheDocument();
    expect(screen.getByText('Could not copy link — try again').textContent).not.toContain('interview-secret-id');
    expect(document.body.textContent).not.toContain('interview-secret-id');
  });
});
