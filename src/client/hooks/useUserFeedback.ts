import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { apiFetch } from '../utils/apiFetch';
import type {
  SubmitUserFeedbackRequest,
  SubmitUserFeedbackResponse,
  UserFeedbackListResponse,
  UserFeedbackPromptStatus,
  UserFeedbackRating,
  UserFeedbackSummary,
  UserFeedbackTrend,
} from '../../shared/types/userFeedback';

export const userFeedbackKeys = {
  all: ['user-feedback'] as const,
  prompt: (project: string | null | undefined) => ['user-feedback', 'prompt', project] as const,
  adminSummary: ['user-feedback', 'admin', 'summary'] as const,
  adminTrend: ['user-feedback', 'admin', 'trend'] as const,
  adminResponses: (rating: UserFeedbackRating | null) =>
    ['user-feedback', 'admin', 'responses', rating] as const,
};

const promptUrl = (project: string, suffix = '') =>
  `/api/user-feedback/prompt${suffix}?project=${encodeURIComponent(project)}`;

/**
 * Is this user outside the 30-day cooldown? The server decides. Pass `enabled:
 * false` while Home is hidden so a hidden page asks nothing.
 */
export function useUserFeedbackPrompt(project: string | null | undefined, enabled = true) {
  return useQuery<UserFeedbackPromptStatus>({
    queryKey: userFeedbackKeys.prompt(project),
    queryFn: () => apiFetch<UserFeedbackPromptStatus>(promptUrl(project!)),
    enabled: Boolean(project) && enabled,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60_000,
  });
}

/** Mutations for the Home prompt: shown, dismiss, and submit. */
export function useUserFeedbackPromptActions(project: string) {
  const markShown = useMutation<void, Error, void>({
    mutationFn: () => apiFetch<void>(promptUrl(project, '/shown'), { method: 'POST' }),
  });
  const dismiss = useMutation<void, Error, void>({
    mutationFn: () => apiFetch<void>(promptUrl(project, '/dismiss'), { method: 'POST' }),
  });
  const submit = useMutation<SubmitUserFeedbackResponse, Error, SubmitUserFeedbackRequest>({
    mutationFn: (request) =>
      apiFetch<SubmitUserFeedbackResponse>(
        `/api/user-feedback/responses?project=${encodeURIComponent(project)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
        },
      ),
  });
  return { markShown, dismiss, submit };
}

// ── Platform Admin (super admin only) ───────────────────────────────────────

const ADMIN_BASE = '/api/platform-admin/user-feedback';

/** All-time KPIs for the User Feedback tab. */
export function useUserFeedbackSummary(enabled = true) {
  return useQuery<UserFeedbackSummary>({
    queryKey: userFeedbackKeys.adminSummary,
    queryFn: () => apiFetch<UserFeedbackSummary>(`${ADMIN_BASE}/summary`),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
}

/** The last 12 weekly buckets for the trend chart. */
export function useUserFeedbackTrend(enabled = true) {
  return useQuery<UserFeedbackTrend>({
    queryKey: userFeedbackKeys.adminTrend,
    queryFn: () => apiFetch<UserFeedbackTrend>(`${ADMIN_BASE}/trend`),
    enabled,
    retry: false,
    staleTime: 30_000,
  });
}

/** Written responses, newest first. `rating` filters this list only. */
export function useUserFeedbackResponses(rating: UserFeedbackRating | null, enabled = true) {
  return useInfiniteQuery<UserFeedbackListResponse>({
    queryKey: userFeedbackKeys.adminResponses(rating),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (rating !== null) params.set('rating', String(rating));
      if (typeof pageParam === 'string') params.set('cursor', pageParam);
      const query = params.toString();
      return apiFetch<UserFeedbackListResponse>(`${ADMIN_BASE}/responses${query ? `?${query}` : ''}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}
