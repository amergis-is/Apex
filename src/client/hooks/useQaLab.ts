import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiFetchError, apiFetch } from '../utils/apiFetch';
import type { WorkItem } from '../types/workitem';
import type {
  QaAdoSuiteSelection,
  QaAdoTestPlanOption,
  QaLabAssistantProposal,
  QaLabCaseComment,
  QaLabCaseRegeneration,
  QaLabCaseReview,
  QaLabCaseRun,
  QaLabCaseRunState,
  QaLabCaseRunStatus,
  QaLabGenerateRequest,
  QaLabSaveCaseRunRequest,
  QaLabGenerationCandidates,
  QaLabNewPlacementApproval,
  QaLabPublishedCase,
  QaLabRunPublishResult,
  QaLabAssignableUsers,
  QaLabWorkItemBug,
  QaLabWorkItemList,
  QaLabWorkItemStates,
  QaLabWorkItemTestCases,
} from '../../shared/types/qaLab';

export const qaLabWorkItemListKey = (project: string | null) =>
  ['qa-lab', 'work-items', project] as const;

/**
 * Every Epic, Feature, PBI, TBI, and Bug in the selected Azure DevOps project.
 */
export function useQaLabWorkItems(project: string | null) {
  const isAdoProject = !!project && project.toLowerCase() !== 'apex';
  return useQuery<QaLabWorkItemList>({
    queryKey: qaLabWorkItemListKey(project),
    queryFn: () =>
      apiFetch(
        `/api/interviews/work-items?project=${encodeURIComponent(project ?? '')}`,
      ),
    enabled: isAdoProject,
    staleTime: 60_000,
  });
}

/** Every state Azure DevOps allows for each QA Lab work item type in the project. */
export function useQaLabWorkItemStates(project: string | null) {
  const isAdoProject = !!project && project.toLowerCase() !== 'apex';
  return useQuery<QaLabWorkItemStates>({
    queryKey: ['qa-lab', 'work-items-states', project],
    queryFn: () =>
      apiFetch(
        `/api/interviews/work-items/states?project=${encodeURIComponent(project ?? '')}`,
      ),
    enabled: isAdoProject,
    staleTime: 5 * 60_000,
  });
}

/** People a Bug in the selected project can be assigned to. */
export function useQaLabAssignableUsers(project: string | null, enabled = true) {
  const isAdoProject = !!project && project.toLowerCase() !== 'apex';
  return useQuery<QaLabAssignableUsers>({
    queryKey: ['qa-lab', 'assignable-users', project],
    queryFn: () =>
      apiFetch(
        `/api/interviews/work-items/assignable-users?project=${encodeURIComponent(project ?? '')}`,
      ),
    enabled: enabled && isAdoProject,
    staleTime: 5 * 60_000,
  });
}

export const qaLabWorkItemKey = (project: string | null, workItemId: number | null) =>
  ['qa-lab', 'work-item-test-cases', project, workItemId] as const;

/**
 * Generated test cases for an ADO work item, resolved server-side through the
 * `adoWorkItemId` stamped on each PRD backlog.
 */
export function useWorkItemTestCases(
  project: string | null,
  workItemId: number | null,
  enabled = true,
) {
  return useQuery<QaLabWorkItemTestCases>({
    queryKey: qaLabWorkItemKey(project, workItemId),
    queryFn: () =>
      apiFetch(
        `/api/interviews/work-items/${workItemId}/test-cases?project=${encodeURIComponent(project ?? '')}`,
      ),
    enabled: enabled && !!project && !!workItemId,
    staleTime: 30_000,
    refetchInterval: (query) =>
      query.state.data?.generation?.testCaseStatus === 'generating'
      || query.state.data?.externalSuite?.status === 'generating'
        ? 5_000
        : false,
  });
}

/** Full fields of the selected work item, for the QA Lab details panel. */
export function useQaLabWorkItemDetail(
  project: string | null,
  workItemId: number | null,
  enabled: boolean,
) {
  return useQuery<WorkItem>({
    queryKey: ['qa-lab', 'work-item-detail', project, workItemId],
    queryFn: () =>
      apiFetch(`/api/workitems/${workItemId}?project=${encodeURIComponent(project ?? '')}`),
    enabled: enabled && !!project && !!workItemId,
    staleTime: 60_000,
  });
}

/** Test Plans and static suites the signed-in user can publish a suite into. */
export function useAdoTestPlanOptions(suiteId: string | null, enabled: boolean) {
  return useQuery<{ plans: QaAdoTestPlanOption[] }>({
    queryKey: ['qa-lab', 'test-plans', suiteId],
    queryFn: () => apiFetch(`/api/interviews/ado-test-suites/${suiteId}/test-plans`),
    enabled: enabled && !!suiteId,
    staleTime: 5 * 60_000,
  });
}

/** PBIs and Bugs beneath an ADO work item, for choosing what to generate. */
export function useAdoGenerationCandidates(
  project: string | null,
  workItemId: number | null,
  enabled: boolean,
) {
  return useQuery<QaLabGenerationCandidates>({
    queryKey: ['qa-lab', 'generation-candidates', project, workItemId],
    queryFn: () =>
      apiFetch(
        `/api/interviews/work-items/${workItemId}/test-cases/candidates?project=${encodeURIComponent(project ?? '')}`,
      ),
    enabled: enabled && !!project && !!workItemId,
    staleTime: 60_000,
  });
}

/**
 * Kicks off on-demand test-case generation for a PRD, optionally overriding the
 * model and effort chosen in the QA Lab composer.
 */
export function useGenerateTestCasesForPrd() {
  const queryClient = useQueryClient();
  return useMutation<
    { started: boolean },
    Error,
    { prdId: string } & QaLabGenerateRequest
  >({
    mutationFn: ({ prdId, model, effort, pbiIds, matchLevel, matchedTitle }) =>
      apiFetch(`/api/interviews/prds/${prdId}/test-cases/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, effort, pbiIds, matchLevel, matchedTitle }),
      }),
    onSuccess: (_data, { prdId }) => {
      void queryClient.invalidateQueries({ queryKey: ['prd-test-cases', prdId] });
      void queryClient.invalidateQueries({ queryKey: ['qa-lab'] });
    },
  });
}

/** Generate cases from ADO itself when the selected item has no Apex PRD. */
export function useGenerateTestCasesForAdoWorkItem() {
  const queryClient = useQueryClient();
  return useMutation<
    { started: boolean; suiteId: string },
    Error,
    { project: string; workItemId: number } & QaLabGenerateRequest
  >({
    mutationFn: ({ project, workItemId, model, effort, targetIds }) =>
      apiFetch(`/api/interviews/work-items/${workItemId}/test-cases/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ project, model, effort, targetIds }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-lab'] });
    },
  });
}

/** Publish an ADO-native generated suite as linked ADO Test Case work items. */
export function usePublishAdoTestSuite() {
  const queryClient = useQueryClient();
  return useMutation<
    {
      published: QaLabPublishedCase[];
      skippedLocalCaseIds: string[];
      failures: Array<{ localCaseId: string; message: string }>;
    },
    Error,
    {
      suiteId: string;
      selections?: Record<string, QaAdoSuiteSelection>;
      localCaseIds?: string[];
      updateLocalCaseIds?: string[];
      newPlacements?: QaLabNewPlacementApproval[];
      newPlacementSelections?: Record<string, string>;
    }
  >({
    mutationFn: async ({
      suiteId,
      selections,
      localCaseIds,
      updateLocalCaseIds,
      newPlacements,
      newPlacementSelections,
    }) => {
      const result = await apiFetch<{
        published: QaLabPublishedCase[];
        skippedLocalCaseIds: string[];
        failures: Array<{ localCaseId: string; message: string }>;
        runs: QaLabRunPublishResult;
      }>(`/api/interviews/ado-test-suites/${suiteId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(selections ? { selections } : {}),
          ...(localCaseIds ? { localCaseIds } : {}),
          ...(updateLocalCaseIds ? { updateLocalCaseIds } : {}),
          ...(newPlacements ? { newPlacements } : {}),
          ...(newPlacementSelections ? { newPlacementSelections } : {}),
        }),
      });
      if (result.failures.length > 0) {
        throw new Error(
          `${result.failures.length} test case${result.failures.length === 1 ? '' : 's'} could not be published: ${result.failures[0].message}`,
        );
      }
      const runFailures = result.runs.failures;
      if (runFailures.length > 0) {
        throw new Error(
          `The cases were published, but the results of ${runFailures.length} case${runFailures.length === 1 ? '' : 's'} were not: ${runFailures[0].message}`,
        );
      }
      return result;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-lab'] });
    },
  });
}

/** Remove generated cases from an ADO-native suite before they are published. */
export function useDeleteAdoTestCases() {
  const queryClient = useQueryClient();
  return useMutation<
    { deletedLocalCaseIds: string[] },
    Error,
    { suiteId: string; localCaseIds: string[] }
  >({
    mutationFn: ({ suiteId, localCaseIds }) =>
      apiFetch(`/api/interviews/ado-test-suites/${suiteId}/delete-cases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ localCaseIds }),
      }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-lab'] });
    },
  });
}

const caseReviewKey = (suiteId: string | null) => ['qa-lab', 'case-review', suiteId] as const;
const CASE_REVIEW_POLL_MS = 5_000;

/**
 * Comments and the latest regeneration per case. Polls while a case is
 * regenerating and refreshes the cases once it finishes.
 */
export function useAdoCaseReview(suiteId: string | null) {
  const queryClient = useQueryClient();
  const query = useQuery<QaLabCaseReview>({
    queryKey: caseReviewKey(suiteId),
    queryFn: () => apiFetch(`/api/interviews/ado-test-suites/${suiteId}/case-review`),
    enabled: !!suiteId,
    refetchInterval: (current) =>
      current.state.data?.regenerations.some((run) => run.status === 'generating')
        ? CASE_REVIEW_POLL_MS
        : false,
  });

  const generatingIds = (query.data?.regenerations ?? [])
    .filter((run) => run.status === 'generating')
    .map((run) => run.id)
    .join(',');
  const previousGeneratingIds = useRef(generatingIds);
  useEffect(() => {
    const stillGenerating = new Set(generatingIds.split(','));
    const finishedOne = previousGeneratingIds.current
      .split(',')
      .some((id) => id.length > 0 && !stillGenerating.has(id));
    previousGeneratingIds.current = generatingIds;
    if (finishedOne) {
      void queryClient.invalidateQueries({ queryKey: ['qa-lab', 'work-item-test-cases'] });
    }
  }, [generatingIds, queryClient]);

  return query;
}

export function useAddCaseComment() {
  const queryClient = useQueryClient();
  return useMutation<QaLabCaseComment, Error, { suiteId: string; localCaseId: string; body: string }>({
    mutationFn: ({ suiteId, localCaseId, body }) =>
      apiFetch(
        `/api/interviews/ado-test-suites/${suiteId}/cases/${encodeURIComponent(localCaseId)}/comments`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ body }),
        },
      ),
    onSettled: (_data, _error, { suiteId }) => {
      void queryClient.invalidateQueries({ queryKey: caseReviewKey(suiteId) });
    },
  });
}

export function useRegenerateCase() {
  const queryClient = useQueryClient();
  return useMutation<QaLabCaseRegeneration, Error, { suiteId: string; localCaseId: string; model?: string }>({
    mutationFn: ({ suiteId, localCaseId, model }) =>
      apiFetch(
        `/api/interviews/ado-test-suites/${suiteId}/cases/${encodeURIComponent(localCaseId)}/regenerate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(model ? { model } : {}),
        },
      ),
    onSettled: (_data, _error, { suiteId }) => {
      void queryClient.invalidateQueries({ queryKey: caseReviewKey(suiteId) });
    },
  });
}

const caseRunKey = (suiteId: string, localCaseId: string) =>
  ['qa-lab', 'case-run', suiteId, localCaseId] as const;

export const caseRunUrl = (suiteId: string, localCaseId: string) =>
  `/api/interviews/ado-test-suites/${suiteId}/cases/${encodeURIComponent(localCaseId)}/run`;

/** The case's steps, the draft in progress, and the last published run. */
export function useCaseRun(suiteId: string, localCaseId: string, enabled: boolean) {
  return useQuery<QaLabCaseRunState>({
    queryKey: caseRunKey(suiteId, localCaseId),
    queryFn: () => apiFetch(caseRunUrl(suiteId, localCaseId)),
    enabled,
  });
}

const runStatusesKey = (suiteId: string | null) => ['qa-lab', 'run-statuses', suiteId] as const;

const runUpdateUrl = (project: string, suiteId: string, localCaseId: string, action: 'pause' | 'resume' | 'new-run') =>
  `${caseRunUrl(suiteId, localCaseId)}/${action}?project=${encodeURIComponent(project)}`;

/** The run status of every case in the suite, by local case id. */
export function useSuiteRunStatuses(project: string, suiteId: string | null, enabled: boolean) {
  return useQuery<{ statuses: QaLabCaseRunStatus[] }, Error, Map<string, QaLabCaseRunStatus>>({
    queryKey: runStatusesKey(suiteId),
    queryFn: () => apiFetch(
      `/api/interviews/ado-test-suites/${suiteId}/run-statuses?project=${encodeURIComponent(project)}`,
    ),
    select: statusesByCase,
    enabled: enabled && !!suiteId,
    staleTime: 15_000,
  });
}

const statusesByCase = ({ statuses }: { statuses: QaLabCaseRunStatus[] }) =>
  new Map(statuses.map((status) => [status.localCaseId, status]));

/** Opens a case for testing: continues its unfinished run, or returns a finished case to active. */
export function useStartCaseRun(project: string, suiteId: string, localCaseId: string) {
  const queryClient = useQueryClient();
  // The saved run changed on the server, so the panel must load it again before QA can edit.
  const onSuccess = () => queryClient.resetQueries({ queryKey: caseRunKey(suiteId, localCaseId) });
  const onSettled = () => {
    void queryClient.invalidateQueries({ queryKey: runStatusesKey(suiteId) });
  };
  const resume = useMutation<QaLabCaseRun, Error, void>({
    mutationFn: () => apiFetch(runUpdateUrl(project, suiteId, localCaseId, 'resume'), { method: 'POST' }),
    onSuccess,
    onSettled,
  });
  const startNew = useMutation<void, Error, void>({
    mutationFn: () => apiFetch(runUpdateUrl(project, suiteId, localCaseId, 'new-run'), { method: 'POST' }),
    onSuccess,
    onSettled,
  });
  return { resume, startNew };
}

/** Run mutations for one case; each refreshes the run state when it settles. */
export function useCaseRunActions(project: string, suiteId: string, localCaseId: string) {
  const queryClient = useQueryClient();
  const url = caseRunUrl(suiteId, localCaseId);
  // Saved results change the row's status, so it is read again with the run.
  const onSettled = () => {
    void queryClient.invalidateQueries({ queryKey: caseRunKey(suiteId, localCaseId) });
    void queryClient.invalidateQueries({ queryKey: runStatusesKey(suiteId) });
  };
  const save = useMutation<QaLabCaseRun, Error, QaLabSaveCaseRunRequest>({
    mutationFn: (body) => apiFetch(url, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
    onSettled,
  });
  const attach = useMutation<QaLabCaseRun, Error, { file: File; stepOrder?: number }>({
    mutationFn: ({ file, stepOrder }) => {
      const form = new FormData();
      form.append('file', file);
      if (stepOrder !== undefined) form.append('stepOrder', String(stepOrder));
      return apiFetch(`${url}/attachments`, { method: 'POST', body: form });
    },
    onSettled,
  });
  const removeAttachment = useMutation<QaLabCaseRun, Error, string>({
    mutationFn: (attachmentId) => apiFetch(`${url}/attachments/${encodeURIComponent(attachmentId)}`, { method: 'DELETE' }),
    onSettled,
  });
  const createBug = useMutation<QaLabCaseRun, Error, { assignedTo?: string } | void>({
    mutationFn: (options) => apiFetch(`${url}/bug`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(options && options.assignedTo ? { assignedTo: options.assignedTo } : {}),
    }),
    onSettled,
  });
  const publish = useMutation<QaLabCaseRun, Error, void>({
    mutationFn: () => apiFetch(`${url}/publish`, { method: 'POST' }),
    onSettled,
  });
  const pause = useMutation<QaLabCaseRun, Error, void>({
    mutationFn: () => apiFetch(runUpdateUrl(project, suiteId, localCaseId, 'pause'), { method: 'POST' }),
    onSettled,
  });
  return { save, attach, removeAttachment, createBug, publish, pause };
}

const proposalsKey = (threadId: string | null) => ['qa-lab', 'assistant-proposals', threadId] as const;

const proposalsUrl = (threadId: string) =>
  `/api/interviews/qa-lab/assistant-threads/${encodeURIComponent(threadId)}/proposals`;

/** Changes Ask Apex proposed that wait for QA, plus ones that failed to apply. */
export function useAssistantProposals(threadId: string | null, isRunning: boolean) {
  return useQuery<QaLabAssistantProposal[]>({
    queryKey: proposalsKey(threadId),
    queryFn: () => apiFetch(proposalsUrl(threadId ?? '')),
    enabled: !!threadId,
    refetchInterval: isRunning ? 3000 : false,
  });
}

/** Confirm or discard proposals; each refreshes the cases and the proposals when it settles. */
export function useAssistantProposalActions(threadId: string | null) {
  const queryClient = useQueryClient();
  const onSettled = () => {
    void queryClient.invalidateQueries({ queryKey: ['qa-lab'] });
  };
  const post = <T,>(path: string) => apiFetch<T>(`${proposalsUrl(threadId ?? '')}${path}`, { method: 'POST' });
  const confirm = useMutation<QaLabAssistantProposal, Error, string>({
    mutationFn: (proposalId) => post(`/${encodeURIComponent(proposalId)}/confirm`),
    onSettled,
  });
  const discard = useMutation<QaLabAssistantProposal, Error, string>({
    mutationFn: (proposalId) => post(`/${encodeURIComponent(proposalId)}/discard`),
    onSettled,
  });
  const confirmAll = useMutation<QaLabAssistantProposal[], Error, void>({
    mutationFn: () => post('/confirm-all'),
    onSettled,
  });
  const discardAll = useMutation<QaLabAssistantProposal[], Error, void>({
    mutationFn: () => post('/discard-all'),
    onSettled,
  });
  return { confirm, discard, confirmAll, discardAll };
}

export function useRestoreCase() {
  const queryClient = useQueryClient();
  return useMutation<QaLabCaseRegeneration, Error, { suiteId: string; regenerationId: string }>({
    mutationFn: ({ suiteId, regenerationId }) =>
      apiFetch(`/api/interviews/ado-test-suites/${suiteId}/regenerations/${regenerationId}/restore`, {
        method: 'POST',
      }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['qa-lab'] });
    },
  });
}

export type QaLabCreateBugErrorKind = 'rejected' | 'forbidden' | 'invalid' | 'unknown';

export class QaLabCreateBugError extends Error {
  constructor(
    message: string,
    readonly kind: QaLabCreateBugErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'QaLabCreateBugError';
  }
}

export function useCreateWorkItemBug(project: string, workItemId: number) {
  return useMutation<
    QaLabWorkItemBug,
    QaLabCreateBugError,
    { title: string; description: string; assignedTo?: string; files: File[] }
  >({
    mutationFn: async ({ title, description, assignedTo, files }) => {
      const form = new FormData();
      form.append('title', title);
      form.append('description', description);
      if (assignedTo) {
        form.append('assignedTo', assignedTo);
      }
      for (const file of files) {
        form.append('files', file);
      }
      try {
        return await apiFetch<QaLabWorkItemBug>(
          `/api/interviews/work-items/${workItemId}/bug?project=${encodeURIComponent(project)}`,
          { method: 'POST', body: form },
        );
      } catch (err) {
        if (err instanceof ApiFetchError) {
          if (err.status === 422) {
            throw new QaLabCreateBugError(err.message, 'rejected', err.status);
          }
          if (err.status === 403) {
            throw new QaLabCreateBugError(err.message, 'forbidden', err.status);
          }
          if (err.status === 400 || err.status === 413) {
            throw new QaLabCreateBugError(err.message, 'invalid', err.status);
          }
          if (err.status >= 500) {
            throw new QaLabCreateBugError(err.message, 'unknown', err.status);
          }
          throw new QaLabCreateBugError(err.message, 'invalid', err.status);
        }
        throw new QaLabCreateBugError(
          err instanceof Error ? err.message : 'Network error',
          'unknown',
        );
      }
    },
  });
}
