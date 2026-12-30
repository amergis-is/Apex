import { act, render, screen } from '@testing-library/react';
import { ChatRunProgressLabel } from '../ChatRunProgressLabel';
import type { ToolProgress } from '../../hooks/useChatStream';

const tool = (overrides: Partial<ToolProgress>): ToolProgress => ({
  callId: 'call-1',
  toolName: 'grep',
  status: 'running',
  ts: Date.now(),
  ...overrides,
});

describe('ChatRunProgressLabel', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('keeps the single-word friendly status while queued', () => {
    render(
      <ChatRunProgressLabel
        fallbackLabel="Queued"
        progressPhase="queued"
        toolProgress={[tool({})]}
      />,
    );
    act(() => jest.advanceTimersByTime(10_000));

    expect(screen.getByText('Starting…')).toBeTruthy();
  });

  it('names the running tool and counts steps', () => {
    render(
      <ChatRunProgressLabel
        fallbackLabel="Thinking…"
        progressPhase="implementation"
        toolProgress={[
          tool({ callId: 'a', toolName: 'glob', status: 'completed' }),
          tool({ callId: 'b', toolName: 'grep', status: 'running' }),
        ]}
      />,
    );

    expect(screen.getByText('Searching the codebase · 2 steps')).toBeTruthy();
  });

  it('names the file the running tool works on', () => {
    render(
      <ChatRunProgressLabel
        fallbackLabel="Thinking…"
        progressPhase="implementation"
        toolProgress={[tool({ toolName: 'read_file', args: { target: 'src/app.ts' } })]}
      />,
    );

    expect(screen.getByText('Reading files: src/app.ts · 1 step')).toBeTruthy();
  });

  it('names a finished connected tool instead of the raw tool id', () => {
    render(
      <ChatRunProgressLabel
        fallbackLabel="mcp:list_applications completed"
        progressPhase="implementation"
        toolProgress={[tool({ toolName: 'mcp:list_applications', status: 'completed' })]}
      />,
    );

    expect(screen.getByText('Listing applications · 1 step')).toBeTruthy();
  });

  it('returns to Thinking when all tools have completed and analysis resumes', () => {
    render(
      <ChatRunProgressLabel
        fallbackLabel="Analysis completed"
        progressPhase="analysis"
        toolProgress={[tool({ toolName: 'mcp:listAllApplications', status: 'completed' })]}
      />,
    );

    expect(screen.getByText('Thinking… · 1 step')).toBeTruthy();
  });

  it('keeps each step on screen long enough to read, then shows the latest one', () => {
    const label = (target: string) => (
      <ChatRunProgressLabel
        fallbackLabel="Thinking…"
        progressPhase="implementation"
        toolProgress={[tool({ toolName: 'read_file', args: { target } })]}
      />
    );
    const { rerender } = render(label('a.ts'));
    rerender(label('b.ts'));
    expect(screen.getByText(/b\.ts/)).toBeTruthy();

    rerender(label('c.ts'));
    act(() => jest.advanceTimersByTime(700));
    rerender(label('d.ts'));
    act(() => jest.advanceTimersByTime(700));
    expect(screen.getByText(/b\.ts/)).toBeTruthy();

    act(() => jest.advanceTimersByTime(200));
    expect(screen.getByText(/d\.ts/)).toBeTruthy();
  });

  it('adds elapsed seconds after the first few seconds', () => {
    render(
      <ChatRunProgressLabel fallbackLabel="Thinking…" progressPhase="analysis" toolProgress={[]} />,
    );
    expect(screen.getByText('Thinking…')).toBeTruthy();

    act(() => jest.advanceTimersByTime(4_000));

    expect(screen.getByText('Thinking… · 4s')).toBeTruthy();
  });

  it('starts counting when the run leaves the queue', () => {
    const { rerender } = render(
      <ChatRunProgressLabel fallbackLabel="Queued" progressPhase="queued" toolProgress={[]} />,
    );
    act(() => jest.advanceTimersByTime(30_000));

    rerender(
      <ChatRunProgressLabel fallbackLabel="Thinking…" progressPhase="analysis" toolProgress={[]} />,
    );
    expect(screen.getByText('Thinking…')).toBeTruthy();

    act(() => jest.advanceTimersByTime(4_000));
    expect(screen.getByText('Thinking… · 4s')).toBeTruthy();
  });
});
