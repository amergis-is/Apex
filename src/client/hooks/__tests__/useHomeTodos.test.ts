import React, { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  homeTodosQueryKey,
  useCreateHomeTodo,
  useHomeTodos,
} from '../useHomeTodos';

const createWrapper = (client: QueryClient) => ({ children }: { children: ReactNode }) =>
  React.createElement(QueryClientProvider, { client }, children);

describe('useHomeTodos', () => {
  beforeEach(() => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [] }),
    }) as jest.Mock;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('stays disabled without a project', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useHomeTodos(null), { wrapper: createWrapper(client) });
    expect(result.current.fetchStatus).toBe('idle');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('fetches with credentials and invalidates after create', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fetchMock = global.fetch as jest.Mock;
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ items: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          id: 't1',
          project: 'MaxView',
          title: 'Task',
          completed: false,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ items: [{ id: 't1', title: 'Task', completed: false }] }),
      });

    const { result: list } = renderHook(() => useHomeTodos('MaxView'), {
      wrapper: createWrapper(client),
    });
    await waitFor(() => expect(list.current.isSuccess).toBe(true));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/projects/MaxView/home-todos',
      { credentials: 'include' },
    );

    const invalidateSpy = jest.spyOn(client, 'invalidateQueries');
    const { result: create } = renderHook(() => useCreateHomeTodo('MaxView'), {
      wrapper: createWrapper(client),
    });
    await act(async () => {
      create.current.mutate({ title: 'Task' });
    });
    await waitFor(() => expect(create.current.isSuccess).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: homeTodosQueryKey('MaxView') });
  });
});