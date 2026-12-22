import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useUserFeatureFlag } from '../useFeatureFlags';

function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

describe('useUserFeatureFlag', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('returns enabled true from GET /api/feature-flags/evaluate?scope=user', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ flags: { 'request-access-free-text': true } }),
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useUserFeatureFlag('request-access-free-text'), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.enabled).toBe(true);
    expect(global.fetch).toHaveBeenCalledWith('/api/feature-flags/evaluate?scope=user', {
      credentials: 'include',
    });
  });

  it('returns enabled false when the evaluate call fails (VT-16)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({ error: 'Internal server error' }),
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useUserFeatureFlag('request-access-free-text'), {
      wrapper: createWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.enabled).toBe(false);
  });
});
