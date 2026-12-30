import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useInteractiveAgentTurn, type InteractiveAgentTurnInput } from '../usePlaybookRuns';

describe('useInteractiveAgentTurn', () => {
  const originalFetch = global.fetch;
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) });
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  async function send(input: InteractiveAgentTurnInput) {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const invalidate = jest.spyOn(client, 'invalidateQueries');
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useInteractiveAgentTurn('Apex', 'run-1', 'row-1'), { wrapper });
    await act(async () => { await result.current.mutateAsync(input); });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return { url, body: JSON.parse(String(init.body)), invalidate };
  }

  it('posts the message, the files and the model to the step', async () => {
    const attachments = [{ id: 'f1', name: 'a.md', type: 'text/markdown', size: 3, content: 'abc' }];
    const { url, body, invalidate } = await send({ message: 'Go', attachments, model: 'model-b' });
    expect(url).toBe('/api/playbooks/runs/run-1/steps/row-1/interactive-turn?project=Apex');
    expect(body).toEqual({ message: 'Go', attachments, model: 'model-b' });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['playbook-step-activity', 'Apex', 'run-1', 'row-1'] });
  });

  it('leaves out the files and the model when there are none', async () => {
    const { body } = await send({ message: 'Go', attachments: [] });
    expect(body).toEqual({ message: 'Go' });
  });
});
