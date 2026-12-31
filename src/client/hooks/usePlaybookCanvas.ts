import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  PlaybookDryRunIssue,
  PlaybookDryRunResult,
  PlaybookGraph,
  PlaybookLayoutPositions,
  PlaybookNotificationRule,
  PlaybookNotificationRuleInput,
  PlaybookRunLimits,
  PlaybookRunLimitsView,
  PlaybookSetupGap,
  PlaybookSkillOption,
  PlaybookSubscriptionMode,
  PlaybookStepTypePaletteItem,
  PlaybookVersionLayout,
} from '../../shared/types/playbook';
import type { PlaybookStepTelemetry } from '../../shared/types/playbookTelemetry';
import { PlaybookApiError } from './usePlaybookDefinitions';
import { useDebouncedValue } from './useDebouncedValue';

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { credentials: 'include', ...init });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const { error, nodeId } = body as { error?: string; nodeId?: unknown };
    throw new PlaybookApiError(
      error ?? `Request failed: ${response.status}`,
      response.status,
      typeof nodeId === 'string' && nodeId ? nodeId : undefined,
    );
  }
  return response.json() as Promise<T>;
}

/**
 * Every problem in the graph on screen, including edits not saved yet. The check runs on the
 * server so the canvas and publish cannot disagree about what is wrong.
 */
export function usePlaybookGraphIssues(
  project: string | undefined,
  graph: PlaybookGraph,
  enabled: boolean,
) {
  const settled = useDebouncedValue(graph, 400);
  return useQuery<{ issues: PlaybookDryRunIssue[]; setup?: PlaybookSetupGap[] }>({
    queryKey: ['playbook-graph-issues', project, JSON.stringify(settled)],
    queryFn: () =>
      apiRequest('/api/playbooks/graph/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project, graph: settled }),
      }),
    enabled: Boolean(project && enabled && settled.nodes.length > 0),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function usePlaybookStepPalette(project: string | undefined, enabled: boolean) {
  return useQuery<{ items: PlaybookStepTypePaletteItem[] }>({
    queryKey: ['playbook-step-palette', project],
    queryFn: () => apiRequest(`/api/playbooks/step-types?project=${encodeURIComponent(project!)}`),
    enabled: Boolean(project && enabled),
    staleTime: 60_000,
  });
}

export function usePlaybookSkills(project: string | undefined) {
  return useQuery<{ skills: PlaybookSkillOption[] }>({
    queryKey: ['playbook-skills', project],
    queryFn: () => apiRequest(`/api/playbooks/skills?project=${encodeURIComponent(project!)}`),
    enabled: Boolean(project),
    staleTime: 60_000,
  });
}

export interface PlaybookAssigneeOption {
  email: string;
  displayName: string;
  apexUserId: string | null;
  canRunPlaybooks: boolean;
}

export function usePlaybookAssignees(project: string | undefined, enabled = true) {
  return useQuery<{ assignees: PlaybookAssigneeOption[] }>({
    queryKey: ['playbook-assignees', project],
    queryFn: () => apiRequest(`/api/playbooks/assignees?project=${encodeURIComponent(project!)}`),
    enabled: Boolean(project) && enabled,
    staleTime: 5 * 60_000,
  });
}

export function usePlaybookVersionLayout(
  project: string | undefined,
  definitionId: string | null,
  versionId: string | null,
  enabled: boolean,
) {
  return useQuery<PlaybookVersionLayout>({
    queryKey: ['playbook-version-layout', project, definitionId, versionId],
    queryFn: () =>
      apiRequest(
        `/api/playbooks/definitions/${encodeURIComponent(definitionId!)}/versions/${encodeURIComponent(versionId!)}/layout?project=${encodeURIComponent(project!)}`,
      ),
    enabled: Boolean(project && definitionId && versionId && enabled),
    staleTime: 0,
  });
}

export function usePlaybookVersionGraph(
  project: string | undefined,
  definitionId: string | null,
  versionId: string | null,
  enabled: boolean,
) {
  return useQuery<{ graph: PlaybookGraph }>({
    queryKey: ['playbook-version-graph', project, definitionId, versionId],
    queryFn: () =>
      apiRequest(
        `/api/playbooks/definitions/${encodeURIComponent(definitionId!)}/versions/${encodeURIComponent(versionId!)}/graph?project=${encodeURIComponent(project!)}`,
      ),
    enabled: Boolean(project && definitionId && versionId && enabled),
    staleTime: 0,
  });
}

/** Live and recent step counts for the dashboard canvas. Polls while enabled, so running counts stay current. */
export function usePlaybookStepTelemetry(
  project: string | undefined,
  definitionId: string | null,
  days: number,
  enabled: boolean,
) {
  return useQuery<PlaybookStepTelemetry>({
    queryKey: ['playbook-step-telemetry', project, definitionId, days],
    queryFn: () =>
      apiRequest(
        `/api/playbooks/definitions/${encodeURIComponent(definitionId!)}/step-telemetry?project=${encodeURIComponent(project!)}&days=${days}`,
      ),
    enabled: Boolean(project && definitionId && enabled),
    staleTime: 15_000,
    refetchInterval: enabled ? 30_000 : false,
  });
}

function notificationRulesQueryKey(project: string | undefined, definitionId: string | null) {
  return ['playbook-notification-rules', project, definitionId] as const;
}

/** The lifecycle notification rules for one Playbook. */
export function usePlaybookNotificationRules(project: string | undefined, definitionId: string | null) {
  return useQuery<{ rules: PlaybookNotificationRule[] }>({
    queryKey: notificationRulesQueryKey(project, definitionId),
    queryFn: () =>
      apiRequest(
        `/api/playbooks/definitions/${encodeURIComponent(definitionId!)}/notification-rules?project=${encodeURIComponent(project!)}`,
      ),
    enabled: Boolean(project && definitionId),
  });
}

/** Saves the whole rule list. The server replaces every rule for the Playbook. */
export function useSavePlaybookNotificationRules(project: string, definitionId: string) {
  const queryClient = useQueryClient();
  return useMutation<{ rules: PlaybookNotificationRule[] }, PlaybookApiError, PlaybookNotificationRuleInput[]>({
    mutationFn: (rules) =>
      apiRequest(
        `/api/playbooks/definitions/${encodeURIComponent(definitionId)}/notification-rules?project=${encodeURIComponent(project)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project, rules }),
        },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: notificationRulesQueryKey(project, definitionId) }),
  });
}

function runLimitsQueryKey(project: string | undefined) {
  return ['playbook-run-limits', project] as const;
}

/** Project-wide Playbook concurrency limits: the values in use, the built-in values, and usage. */
export function usePlaybookRunLimits(project: string | undefined) {
  return useQuery<PlaybookRunLimitsView>({
    queryKey: runLimitsQueryKey(project),
    queryFn: () => apiRequest(`/api/playbooks/limits?project=${encodeURIComponent(project!)}`),
    enabled: Boolean(project),
  });
}

/** Saves the project's limit overrides. A field left out of the body takes its built-in value. */
export function useSavePlaybookRunLimits(project: string) {
  const queryClient = useQueryClient();
  return useMutation<PlaybookRunLimitsView, PlaybookApiError, PlaybookRunLimits>({
    mutationFn: (limits) =>
      apiRequest(`/api/playbooks/limits?project=${encodeURIComponent(project)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(limits),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: runLimitsQueryKey(project) }),
  });
}

function mutedDefinitionsQueryKey(project: string | undefined) {
  return ['playbook-muted-definitions', project] as const;
}

/** The Playbooks the signed-in user muted in this project. */
export function usePlaybookMutedDefinitions(project: string | undefined) {
  return useQuery<{ mutedDefinitionIds: string[] }>({
    queryKey: mutedDefinitionsQueryKey(project),
    queryFn: () => apiRequest(`/api/playbooks/subscriptions?project=${encodeURIComponent(project!)}`),
    enabled: Boolean(project),
  });
}

/** Sets the signed-in user's watch or mute setting for one Playbook. */
export function useSetPlaybookSubscription(project: string) {
  const queryClient = useQueryClient();
  return useMutation<
    { definitionId: string; mode: PlaybookSubscriptionMode },
    PlaybookApiError,
    { definitionId: string; mode: PlaybookSubscriptionMode }
  >({
    mutationFn: ({ definitionId, mode }) =>
      apiRequest(
        `/api/playbooks/definitions/${encodeURIComponent(definitionId)}/subscription?project=${encodeURIComponent(project)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode }),
        },
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: mutedDefinitionsQueryKey(project) }),
  });
}

export function useValidatePlaybookConnection(project: string) {
  return useMutation<{ ok: true }, PlaybookApiError, { graph: PlaybookGraph }>({
    mutationFn: (body) =>
      apiRequest('/api/playbooks/graph/validate-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project, graph: body.graph }),
      }),
  });
}

export function useSavePlaybookLayout(
  project: string,
  definitionId: string,
  versionId: string,
) {
  const queryClient = useQueryClient();
  return useMutation<PlaybookVersionLayout, PlaybookApiError, PlaybookLayoutPositions>({
    mutationFn: (positions) =>
      apiRequest(
        `/api/playbooks/definitions/${encodeURIComponent(definitionId)}/versions/${encodeURIComponent(versionId)}/layout`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project, positions }),
        },
      ),
    onSuccess: (layout) => {
      queryClient.setQueryData(
        ['playbook-version-layout', project, definitionId, versionId],
        layout,
      );
    },
  });
}

export function usePlaybookDryRun(project: string, definitionId: string) {
  return useMutation<PlaybookDryRunResult, PlaybookApiError, Record<string, unknown>>({
    mutationFn: (stubs) =>
      apiRequest(`/api/playbooks/definitions/${encodeURIComponent(definitionId)}/dry-run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project, stubs }),
      }),
  });
}
