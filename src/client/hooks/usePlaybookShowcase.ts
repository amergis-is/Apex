import { useQuery } from '@tanstack/react-query';
import type {
  PlaybookShowcaseItem,
  PlaybookShowcaseModule,
} from '../../shared/types/playbookShowcase';

interface ShowcaseResponse {
  items: PlaybookShowcaseItem[];
}

export function playbookShowcaseQueryKey(module?: PlaybookShowcaseModule, limit?: number) {
  return ['playbooks', 'showcase', module ?? 'all', limit ?? 20] as const;
}

export function usePlaybookShowcase(options?: {
  module?: PlaybookShowcaseModule;
  limit?: number;
  enabled?: boolean;
}) {
  const { module, limit, enabled = true } = options ?? {};
  return useQuery<PlaybookShowcaseItem[]>({
    queryKey: playbookShowcaseQueryKey(module, limit),
    enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const params = new URLSearchParams();
      if (module) params.set('module', module);
      if (limit) params.set('limit', String(limit));
      const qs = params.toString();
      const response = await fetch(`/api/playbooks/showcase${qs ? `?${qs}` : ''}`, {
        credentials: 'include',
      });
      if (!response.ok) {
        throw new Error(`Failed to load Playbook showcase (${response.status})`);
      }
      const data = (await response.json()) as ShowcaseResponse;
      return data.items ?? [];
    },
  });
}
