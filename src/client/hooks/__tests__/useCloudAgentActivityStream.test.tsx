import { act, renderHook } from '@testing-library/react';
import { useCloudAgentActivityStream } from '../useDevWorkbench';

class MockEventSource {
  static instances: MockEventSource[] = [];
  readonly url: string;
  readonly withCredentials: boolean;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;

  constructor(url: string, init?: EventSourceInit) {
    this.url = url;
    this.withCredentials = Boolean(init?.withCredentials);
    MockEventSource.instances.push(this);
  }

  close(): void {
    this.closed = true;
  }

  emit(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }
}

beforeEach(() => {
  MockEventSource.instances = [];
  Object.defineProperty(globalThis, 'EventSource', {
    configurable: true,
    writable: true,
    value: MockEventSource,
  });
});

afterAll(() => {
  Reflect.deleteProperty(globalThis, 'EventSource');
});

describe('useCloudAgentActivityStream', () => {
  it('opens the run-scoped stream and removes replay duplicates', () => {
    const { result } = renderHook(() =>
      useCloudAgentActivityStream('session-1', 'run-1', true));
    const source = MockEventSource.instances[0];

    expect(source.url).toBe(
      '/api/dev-workbench/sessions/session-1/cloud-agent/stream?runId=run-1',
    );
    expect(source.withCredentials).toBe(true);

    const activity = {
      type: 'activity',
      event: {
        id: '1:assistant:0',
        kind: 'assistant',
        title: 'Agent update',
        detail: 'Updating the route.',
      },
    };
    act(() => {
      source.onopen?.();
      source.emit(activity);
      source.emit(activity);
    });

    expect(result.current.isConnected).toBe(true);
    expect(result.current.events).toHaveLength(1);
    expect(result.current.events[0].detail).toBe('Updating the route.');
  });

  it('joins consecutive reply chunks into one log row', () => {
    const { result } = renderHook(() =>
      useCloudAgentActivityStream('session-1', 'run-1', true));
    const source = MockEventSource.instances[0];

    act(() => {
      source.emit({
        type: 'activity',
        event: { id: 'a1', kind: 'assistant', title: 'Assistant', detail: 'if' },
      });
      source.emit({
        type: 'activity',
        event: { id: 'a2', kind: 'assistant', title: 'Assistant', detail: ' needed' },
      });
    });

    expect(result.current.events).toHaveLength(1);
    expect(result.current.events[0].detail).toBe('if needed');
  });

  it('closes after the server finishes replaying the run', () => {
    const { result } = renderHook(() =>
      useCloudAgentActivityStream('session-1', 'run-1', true));
    const source = MockEventSource.instances[0];

    act(() => {
      source.onopen?.();
      source.emit({ type: 'stream_end' });
    });

    expect(source.closed).toBe(true);
    expect(result.current.isConnected).toBe(false);
  });

  describe('when the server refuses or drops the stream', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    const latest = () => MockEventSource.instances[MockEventSource.instances.length - 1];
    const row = (id: string) => ({
      type: 'activity', event: { id, kind: 'tool', title: `Tool ${id}`, status: 'completed' },
    });

    it('connects again until the agent exists, without an error', () => {
      const { result } = renderHook(() => useCloudAgentActivityStream('session-1', 'run-1', true));

      act(() => latest().onerror?.());
      expect(MockEventSource.instances[0].closed).toBe(true);
      expect(result.current.error).toBeNull();
      act(() => { jest.advanceTimersByTime(2_000); });
      expect(MockEventSource.instances).toHaveLength(2);

      act(() => {
        latest().onopen?.();
        latest().emit(row('1'));
      });
      expect(result.current).toMatchObject({ isConnected: true, error: null });
      expect(result.current.events).toHaveLength(1);
    });

    it('keeps the rows it has when a reconnect replays them', () => {
      const { result } = renderHook(() => useCloudAgentActivityStream('session-1', 'run-1', true));
      act(() => latest().emit(row('1')));
      act(() => latest().emit({ type: 'stream_error', error: 'Cursor dropped the stream' }));
      act(() => { jest.advanceTimersByTime(2_000); });
      act(() => {
        latest().emit(row('1'));
        latest().emit(row('2'));
      });

      expect(result.current.events.map((event) => event.id)).toEqual(['1', '2']);
    });

    it('says so after many failures and still tries', () => {
      const { result } = renderHook(() => useCloudAgentActivityStream('session-1', 'run-1', true));
      for (let failure = 0; failure < 12; failure += 1) {
        act(() => latest().onerror?.());
        act(() => { jest.advanceTimersByTime(10_000); });
      }

      expect(result.current.error).toContain('keeps trying');
      expect(MockEventSource.instances).toHaveLength(13);
    });

    it('tries once for a run that has ended', () => {
      const { result } = renderHook(() =>
        useCloudAgentActivityStream('session-1', 'run-1', true, { live: false }));
      act(() => latest().onerror?.());
      act(() => { jest.advanceTimersByTime(60_000); });

      expect(MockEventSource.instances).toHaveLength(1);
      expect(result.current.error).toBe('The activity log could not be loaded.');
    });

    it('stops when the page closes', () => {
      const { unmount } = renderHook(() => useCloudAgentActivityStream('session-1', 'run-1', true));
      act(() => latest().onerror?.());
      unmount();
      act(() => { jest.advanceTimersByTime(60_000); });

      expect(MockEventSource.instances).toHaveLength(1);
    });
  });

  it('does not connect until the run can be streamed', () => {
    renderHook(() => useCloudAgentActivityStream('session-1', 'run-1', false));
    expect(MockEventSource.instances).toHaveLength(0);
  });
});
