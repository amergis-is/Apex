import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ClearHomeTodosCompletedResponse,
  CreateHomeTodoInput,
  HomeTodo,
  HomeTodosListResponse,
  PatchHomeTodoInput,
} from '../../shared/types/homeTodos';

export class HomeTodosApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'HomeTodosApiError';
    this.status = status;
    this.code = code;
  }
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'include', ...init });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new HomeTodosApiError(
      body.error ?? `Request failed: ${response.status}`,
      response.status,
      body.code,
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

function todosUrl(project: string, suffix?: string): string {
  const base = `/api/projects/${encodeURIComponent(project)}/home-todos`;
  return suffix ? `${base}/${suffix}` : base;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export const homeTodosQueryKey = (project: string) => ['home-todos', project] as const;

export function useHomeTodos(project: string | null | undefined, enabled = true) {
  return useQuery<HomeTodo[]>({
    queryKey: homeTodosQueryKey(project ?? ''),
    queryFn: async () => {
      const data = await apiFetch<HomeTodosListResponse>(todosUrl(project!));
      return data.items;
    },
    enabled: Boolean(project) && enabled,
    staleTime: 60_000,
  });
}

function useInvalidateHomeTodos(project: string | null | undefined) {
  const queryClient = useQueryClient();
  return () => {
    if (!project) return;
    void queryClient.invalidateQueries({ queryKey: homeTodosQueryKey(project) });
  };
}

export function useCreateHomeTodo(project: string | null | undefined) {
  const invalidate = useInvalidateHomeTodos(project);
  return useMutation<HomeTodo, HomeTodosApiError, CreateHomeTodoInput>({
    mutationFn: (input) =>
      apiFetch<HomeTodo>(todosUrl(project!), {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      }),
    onSuccess: invalidate,
  });
}

export function usePatchHomeTodo(project: string | null | undefined) {
  const invalidate = useInvalidateHomeTodos(project);
  return useMutation<HomeTodo, HomeTodosApiError, { id: string; input: PatchHomeTodoInput }>({
    mutationFn: ({ id, input }) =>
      apiFetch<HomeTodo>(todosUrl(project!, encodeURIComponent(id)), {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      }),
    onSuccess: invalidate,
  });
}

export function useDeleteHomeTodo(project: string | null | undefined) {
  const invalidate = useInvalidateHomeTodos(project);
  return useMutation<void, HomeTodosApiError, { id: string }>({
    mutationFn: ({ id }) =>
      apiFetch<void>(todosUrl(project!, encodeURIComponent(id)), { method: 'DELETE' }),
    onSuccess: invalidate,
  });
}

export function useClearCompletedHomeTodos(project: string | null | undefined) {
  const invalidate = useInvalidateHomeTodos(project);
  return useMutation<ClearHomeTodosCompletedResponse, HomeTodosApiError, void>({
    mutationFn: () =>
      apiFetch<ClearHomeTodosCompletedResponse>(todosUrl(project!, 'completed'), {
        method: 'DELETE',
      }),
    onSuccess: invalidate,
  });
}