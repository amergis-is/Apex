import React from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PlaybookDefinitionDetail } from '../../../shared/types/playbook';
import type { PlaybookTemplateDetail } from '../../../shared/types/playbookTemplates';
import { PlaybookTemplateUpdateBanner } from '../PlaybookTemplateUpdateBanner';

const PROJECT = 'Project A';
const TEMPLATE_KEY = 'core-interview';
const DEFINITION_ID = 'def-1';

let fetchMock: jest.Mock;

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function templateDetail(
  installState: PlaybookTemplateDetail['installState'],
  templateVersion = 9,
  installedTemplateVersion: number | null = installState === 'update-available' ? 8 : 9,
): PlaybookTemplateDetail {
  return {
    templateKey: TEMPLATE_KEY,
    templateVersion,
    displayName: 'Core interview',
    summary: 'Summary',
    category: 'interview',
    tags: [],
    graphFile: 'interview.json',
    requiredFlags: [],
    requiredPermissions: [],
    installPolicy: 'one-per-project',
    installState,
    installedDefinitionId: DEFINITION_ID,
    installedTemplateVersion,
    stepSummary: ['notify'],
    graph: { nodes: [{ id: 'notify', stepType: 'notify' }], edges: [] },
  };
}

function definitionDetail(copyVersion: number | null = 8): PlaybookDefinitionDetail {
  return {
    definition: {
      id: DEFINITION_ID,
      project: PROJECT,
      name: 'Copy',
      description: null,
      templateKey: TEMPLATE_KEY,
      templateVersion: copyVersion,
      createdBy: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    draft: {
      id: 'draft-1',
      definitionId: DEFINITION_ID,
      nextVersionNumber: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      graph: { nodes: [{ id: 'notify', stepType: 'notify' }], edges: [] },
    },
    versions: [],
    currentPublishedVersionId: null,
  };
}

function installDefinitionResponse(): PlaybookDefinitionDetail {
  return {
    ...definitionDetail(9),
    definition: { ...definitionDetail(9).definition, id: 'def-new', templateVersion: 9 },
  };
}

function renderWithClient(
  client: QueryClient,
  detail: PlaybookDefinitionDetail,
  testId = 'playbook-template-update',
) {
  return render(
    <QueryClientProvider client={client}>
      <PlaybookTemplateUpdateBanner project={PROJECT} detail={detail} data-testid={testId} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchMock = jest.fn() as jest.Mock;
  global.fetch = fetchMock;
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('shows catalog and copy versions when installState is update-available', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData(
    ['playbook-template', PROJECT, TEMPLATE_KEY],
    templateDetail('update-available', 9, 8),
  );

  renderWithClient(client, definitionDetail(8));
  expect(await screen.findByRole('status')).toHaveTextContent('version 9 is available');
  expect(screen.getByRole('status')).toHaveTextContent('This copy is on version 8');
});

it('does not show the banner during or after install when stale cache was cleared', async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  client.setQueryData(
    ['playbook-template', PROJECT, TEMPLATE_KEY],
    templateDetail('update-available'),
  );

  const staleDetail = definitionDetail(8);
  const view = renderWithClient(client, staleDetail);
  await screen.findByRole('status');
  view.unmount();

  let resolveTemplate!: (value: Response) => void;
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'POST' && url.includes('/install')) {
      return Promise.resolve(response(installDefinitionResponse(), 201));
    }
    if (url.includes('/api/playbooks/templates/') && !url.includes('/install')) {
      return new Promise<Response>((resolve) => {
        resolveTemplate = resolve;
      });
    }
    return Promise.reject(new Error(`Unexpected fetch: ${url}`));
  });

  const { useInstallPlaybookTemplate } = await import('../../hooks/usePlaybookTemplates');
  const wrapper = ({ children }: React.PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useInstallPlaybookTemplate(PROJECT), { wrapper });

  await act(async () => {
    await result.current.mutateAsync(TEMPLATE_KEY);
  });

  renderWithClient(client, installDefinitionResponse(), 'banner-after-install');
  expect(screen.queryByTestId('banner-after-install')).not.toBeInTheDocument();

  await act(async () => {
    resolveTemplate(response(templateDetail('published', 9, 9)));
  });
  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(`/api/playbooks/templates/${encodeURIComponent(TEMPLATE_KEY)}`),
      expect.objectContaining({ credentials: 'include' }),
    );
  });
  expect(screen.queryByTestId('banner-after-install')).not.toBeInTheDocument();
});
