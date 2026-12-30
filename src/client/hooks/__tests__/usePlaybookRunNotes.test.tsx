import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { usePlaybookRunWithCurrentNotes } from '../usePlaybookRuns';
import type { PlaybookRunDetail } from '../../../shared/types/playbook';

const originalFetch = global.fetch;
const fetchMock = jest.fn();

const runWith = (outputInline: Record<string, unknown> | null) => ({
  runId: 'run-1',
  steps: [{ id: 'evidence', status: 'completed', outputInline }],
}) as unknown as PlaybookRunDetail;

function show(run: PlaybookRunDetail) {
  const client = new QueryClient();
  return renderHook(() => usePlaybookRunWithCurrentNotes('Apex', run), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

describe('usePlaybookRunWithCurrentNotes', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterAll(() => { global.fetch = originalFetch; });

  it('puts the current CI status in place of the recorded one, also for an old run', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ stepRunId: 'evidence', text: 'CI checks: 3 of 3 passed.', attention: false, pending: false }],
    });
    const { result } = show(runWith({ headSha: 'abc', checkSummary: 'No CI checks ran on this pull request.' }));
    await waitFor(() => expect(result.current?.steps[0].outputInline).toMatchObject({
      headSha: 'abc', statusNote: 'CI checks: 3 of 3 passed.', statusAttention: false,
    }));
    expect(String(fetchMock.mock.calls[0][0])).toBe('/api/playbooks/runs/run-1/status-notes?project=Apex');
  });

  it('asks for nothing when no step has a note', () => {
    const run = runWith(null);
    expect(show(run).result.current).toBe(run);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
