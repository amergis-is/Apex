import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { interviewLoadHttpStatus, useInterview } from '../useInterviews';
import { ApiFetchError } from '../../utils/apiFetch';

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function mockStatus(status: number) {
  global.fetch = jest.fn().mockResolvedValue({
    ok: false,
    status,
    json: async () => ({ error: status === 404 ? 'Interview not found' : 'Forbidden' }),
  }) as unknown as typeof fetch;
}

describe('useInterview load status', () => {
  it('VT-13 exposes HTTP 403 and the body has no Interview content', async () => {
    mockStatus(403);
    const { result } = renderHook(() => useInterview('abc'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(interviewLoadHttpStatus(result.current.error)).toBe(403);
    expect(result.current.error?.message).toBe('Forbidden');
    expect(result.current.data).toBeUndefined();
    expect(result.current.error?.message).not.toMatch(/title|owner/i);
  });

  it('VT-15 exposes HTTP 404 for a deleted Interview', async () => {
    mockStatus(404);
    const { result } = renderHook(() => useInterview('abc'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(interviewLoadHttpStatus(result.current.error)).toBe(404);
    expect(result.current.error?.message).toBe('Interview not found');
  });

  it('VT-14 has no status when the access check cannot finish', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('Failed to fetch')) as unknown as typeof fetch;
    const { result } = renderHook(() => useInterview('abc'), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(interviewLoadHttpStatus(result.current.error)).toBeNull();
    expect(result.current.error).not.toBeInstanceOf(ApiFetchError);
  });

  it('VT-10 loads one Interview once per open', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'abc', title: 'Shared interview', authorId: 'owner' }),
    }) as unknown as typeof fetch;
    const { result } = renderHook(() => useInterview('abc'), { wrapper });

    await waitFor(() => expect(result.current.data?.id).toBe('abc'));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toBe('/api/interviews/abc');
  });
});
