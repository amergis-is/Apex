import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

interface CostWarning {
  costWarningUsd: number | null;
}

async function request(project: string, definitionId: string, init?: RequestInit): Promise<CostWarning> {
  const response = await fetch(
    `/api/playbooks/definitions/${encodeURIComponent(definitionId)}/cost-warning?project=${encodeURIComponent(project)}`,
    { credentials: 'include', ...init },
  );
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(body.error ?? `Request failed: ${response.status}`);
  }
  return response.json();
}

export function usePlaybookCostWarning(project: string, definitionId: string) {
  return useQuery<CostWarning>({
    queryKey: ['playbook-cost-warning', project, definitionId],
    queryFn: () => request(project, definitionId),
  });
}

export function useSavePlaybookCostWarning(project: string, definitionId: string) {
  const queryClient = useQueryClient();
  return useMutation<CostWarning, Error, number | null>({
    mutationFn: (costWarningUsd) => request(project, definitionId, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ costWarningUsd }),
    }),
    onSuccess: (data) => queryClient.setQueryData(['playbook-cost-warning', project, definitionId], data),
  });
}
