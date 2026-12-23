import { act, fireEvent, render, screen } from '@testing-library/react';
import { NotificationProvider, useNotificationContext } from '../NotificationContext';

jest.mock('../../hooks/useGenerationSoundSettings', () => ({
  useGenerationSoundSettings: () => ({
    data: { generationSoundEnabled: true, generationSoundId: 'bell' },
  }),
}));

jest.mock('../../utils/generationSound', () => ({
  playGenerationSound: jest.fn(),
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

function Probe() {
  const { toasts, unreadCount, showLocalToast } = useNotificationContext();
  return (
    <div>
      <span {...{ 'data-testid': 'unread-count' }}>{unreadCount}</span>
      <span {...{ 'data-testid': 'toast-count' }}>{toasts.length}</span>
      <ul>
        {toasts.map((toast) => (
          <li key={toast.id}>{`${toast.type}:${toast.title}`}</li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => showLocalToast('Link copied')}
        {...{ 'data-testid': 'raise-local-toast' }}
      >
        Raise
      </button>
    </div>
  );
}

describe('NotificationContext showLocalToast', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    MockEventSource.instances = [];
    Object.defineProperty(globalThis, 'EventSource', {
      writable: true,
      configurable: true,
      value: MockEventSource,
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ count: 2 }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  async function flushUnread() {
    await act(async () => {
      await Promise.resolve();
    });
  }

  it('DoD-2 VT-09 adds a local toast, trims to 3, and leaves unreadCount unchanged', async () => {
    render(
      <NotificationProvider>
        <Probe />
      </NotificationProvider>,
    );
    await flushUnread();
    expect(screen.getByTestId('unread-count')).toHaveTextContent('2');

    for (let i = 0; i < 4; i += 1) {
      fireEvent.click(screen.getByTestId('raise-local-toast'));
    }

    expect(screen.getByTestId('toast-count')).toHaveTextContent('3');
    expect(screen.getByTestId('unread-count')).toHaveTextContent('2');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('user-action:Link copied');
  });

  it('VT-09 dismisses a local toast after 5 seconds', async () => {
    render(
      <NotificationProvider>
        <Probe />
      </NotificationProvider>,
    );
    await flushUnread();
    fireEvent.click(screen.getByTestId('raise-local-toast'));
    expect(screen.getByTestId('toast-count')).toHaveTextContent('1');

    act(() => {
      jest.advanceTimersByTime(5000);
    });

    expect(screen.getByTestId('toast-count')).toHaveTextContent('0');
    expect(screen.getByTestId('unread-count')).toHaveTextContent('2');
  });
});
