import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PlaybookDefinitionDetail } from '../../../shared/types/playbook';
import type { PlaybookTemplateDetail } from '../../../shared/types/playbookTemplates';
import {
  playbookDefinitionKeys,
  useCreatePlaybookDefinition,
  useDeletePlaybookDefinition,
  useDeprecatePlaybookVersion,
  usePlaybookDefinition,
  usePlaybookDefinitions,
  usePublishPlaybookDraft,
  useSavePlaybookDraft,
} from '../usePlaybookDefinitions';
import { usePlaybookTemplates } from '../usePlaybookTemplates';

const PROJECT = 'Apex & Lab';
const GRAPH = { nodes: [{ id: 'notify', stepType: 'notify' }], edges: [] };

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } },
  });
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: React.PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, invalidate, wrapper };
}

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

afterEach(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  global.fetch = jest.fn() as unknown as typeof fetch;
});

it('requests project-scoped list and detail URLs and disables detail without a selection', async () => {
  const fetchMock = (global.fetch as jest.Mock)
    .mockResolvedValueOnce(response({ definitions: [] }))
    .mockResolvedValueOnce(response({ definition: {}, draft: {}, versions: [] }));
  const { wrapper } = setup();

  const list = renderHook(() => usePlaybookDefinitions(PROJECT), { wrapper });
  const detail = renderHook(() => usePlaybookDefinition(PROJECT, 'def/1'), { wrapper });
  renderHook(() => usePlaybookDefinition(PROJECT, null), { wrapper });

  await waitFor(() => expect(list.result.current.isSuccess).toBe(true));
  await waitFor(() => expect(detail.result.current.isSuccess).toBe(true));
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/playbooks/definitions?project=Apex%20%26%20Lab',
    { credentials: 'include' },
  );
  expect(fetchMock).toHaveBeenCalledWith(
    '/api/playbooks/definitions/def%2F1?project=Apex%20%26%20Lab',
    { credentials: 'include' },
  );
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('sends lifecycle mutation contracts and invalidates only definition queries', async () => {
  const fetchMock = (global.fetch as jest.Mock)
    .mockResolvedValue(response({ definition: {}, draft: {}, versions: [] }, 201));
  const { wrapper, invalidate } = setup();
  const hooks = renderHook(
    () => ({
      create: useCreatePlaybookDefinition(PROJECT),
      save: useSavePlaybookDraft(PROJECT, 'def-1'),
      publish: usePublishPlaybookDraft(PROJECT, 'def-1'),
      deprecate: useDeprecatePlaybookVersion(PROJECT, 'def-1'),
    }),
    { wrapper },
  );

  await act(async () => {
    await hooks.result.current.create.mutateAsync({ name: 'Definition', description: '', graph: GRAPH });
    await hooks.result.current.save.mutateAsync({
      name: 'Definition',
      description: 'Changed',
      graph: GRAPH,
      expectedDraftUpdatedAt: 'rev-1',
    });
    await hooks.result.current.publish.mutateAsync({ expectedDraftUpdatedAt: 'rev-2' });
    await hooks.result.current.deprecate.mutateAsync({ versionId: 'version/2' });
  });

  expect(fetchMock.mock.calls.map(([url, init]) => [url, (init as RequestInit).method])).toEqual([
    ['/api/playbooks/definitions', 'POST'],
    ['/api/playbooks/definitions/def-1/draft', 'PUT'],
    ['/api/playbooks/definitions/def-1/publish', 'POST'],
    ['/api/playbooks/definitions/def-1/versions/version%2F2/deprecate', 'POST'],
  ]);
  expect(JSON.parse(String((fetchMock.mock.calls[2][1] as RequestInit).body))).toEqual({
    project: PROJECT,
    expectedDraftUpdatedAt: 'rev-2',
  });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['playbook-definitions', PROJECT] });
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['playbook-definition', PROJECT, 'def-1'] });
  expect(invalidate).not.toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['playbook-runs'] }));
});

it('preserves status and server error text for stale conflict handling', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(
    response({ error: 'Draft revision is stale.' }, 409),
  );
  const { wrapper } = setup();
  const hook = renderHook(() => usePublishPlaybookDraft(PROJECT, 'def-1'), { wrapper });

  await expect(
    hook.result.current.mutateAsync({ expectedDraftUpdatedAt: 'old-revision' }),
  ).rejects.toMatchObject({ message: 'Draft revision is stale.', status: 409 });
});

it('keeps the step a validation error names so the canvas can select it', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(
    response({ error: 'Branch step "branch-1" cannot use "approval-1.decision".', nodeId: 'branch-1' }, 400),
  );
  const { wrapper } = setup();
  const hook = renderHook(() => usePublishPlaybookDraft(PROJECT, 'def-1'), { wrapper });

  await expect(
    hook.result.current.mutateAsync({ expectedDraftUpdatedAt: 'revision' }),
  ).rejects.toMatchObject({ status: 400, nodeId: 'branch-1' });
});

const PROJECT_B = 'Other project';
const TEMPLATE_KEY = 'core-interview';
const TEMPLATE_KEY_OTHER = 'requirements-pr';
const DEFINITION_ID = 'def-delete-me';

function cacheSetup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  const removeQueries = jest.spyOn(client, 'removeQueries');
  const invalidateQueries = jest.spyOn(client, 'invalidateQueries');
  const wrapper = ({ children }: React.PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { client, removeQueries, invalidateQueries, wrapper };
}

function definitionDetailForDelete(templateKey: string | null): PlaybookDefinitionDetail {
  return {
    definition: {
      id: DEFINITION_ID,
      project: PROJECT,
      name: 'Copy',
      description: null,
      templateKey,
      templateVersion: 8,
      createdBy: 'user-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
    draft: {
      id: 'draft-1',
      definitionId: DEFINITION_ID,
      nextVersionNumber: 1,
      updatedAt: '2026-01-01T00:00:00.000Z',
      graph: GRAPH,
    },
    versions: [],
    currentPublishedVersionId: null,
  };
}

function staleTemplate(templateKey: string): PlaybookTemplateDetail {
  return {
    templateKey,
    templateVersion: 9,
    displayName: 'Core interview',
    summary: 'Summary',
    category: 'interview',
    tags: [],
    graphFile: 'interview.json',
    requiredFlags: [],
    requiredPermissions: [],
    installPolicy: 'one-per-project',
    installState: 'update-available',
    installedDefinitionId: DEFINITION_ID,
    installedTemplateVersion: 8,
    stepSummary: ['notify'],
    graph: GRAPH,
  };
}

it('removes single-template cache and refreshes template list on successful delete', async () => {
  const fetchMock = (global.fetch as jest.Mock)
    .mockResolvedValueOnce(response({ templates: [] }))
    .mockResolvedValueOnce(response(undefined, 204))
    .mockResolvedValueOnce(response({ templates: [] }));
  const { client, removeQueries, invalidateQueries, wrapper } = cacheSetup();
  const templateCacheKey = ['playbook-template', PROJECT, TEMPLATE_KEY] as const;
  const otherTemplateKey = ['playbook-template', PROJECT_B, TEMPLATE_KEY_OTHER] as const;
  client.setQueryData(
    playbookDefinitionKeys.detail(PROJECT, DEFINITION_ID),
    definitionDetailForDelete(TEMPLATE_KEY),
  );
  client.setQueryData(templateCacheKey, staleTemplate(TEMPLATE_KEY));
  client.setQueryData(otherTemplateKey, staleTemplate(TEMPLATE_KEY_OTHER));

  renderHook(() => usePlaybookTemplates(PROJECT, true), { wrapper });
  const hook = renderHook(() => useDeletePlaybookDefinition(PROJECT), { wrapper });
  await act(async () => {
    await hook.result.current.mutateAsync(DEFINITION_ID);
  });

  expect(removeQueries).toHaveBeenCalledWith({ queryKey: templateCacheKey });
  expect(client.getQueryData(templateCacheKey)).toBeUndefined();
  expect(client.getQueryData(otherTemplateKey)).toEqual(staleTemplate(TEMPLATE_KEY_OTHER));
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['playbook-templates', PROJECT] });
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: playbookDefinitionKeys.list(PROJECT) });
  expect(invalidateQueries).toHaveBeenCalledWith({
    queryKey: playbookDefinitionKeys.detail(PROJECT, DEFINITION_ID),
  });
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['playbook-runs', PROJECT] });
  expect(invalidateQueries).toHaveBeenCalledWith({
    queryKey: ['playbook-runnable-versions', PROJECT],
  });
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/playbooks/templates?project=${encodeURIComponent(PROJECT)}`,
      { credentials: 'include' },
    ),
  );
});

it('keeps template cache when delete fails', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(response({ error: 'Active run' }, 409));
  const { client, invalidateQueries, wrapper } = cacheSetup();
  const templateCacheKey = ['playbook-template', PROJECT, TEMPLATE_KEY] as const;
  const seeded = staleTemplate(TEMPLATE_KEY);
  client.setQueryData(
    playbookDefinitionKeys.detail(PROJECT, DEFINITION_ID),
    definitionDetailForDelete(TEMPLATE_KEY),
  );
  client.setQueryData(templateCacheKey, seeded);

  const hook = renderHook(() => useDeletePlaybookDefinition(PROJECT), { wrapper });
  await expect(hook.result.current.mutateAsync(DEFINITION_ID)).rejects.toThrow();
  expect(client.getQueryData(templateCacheKey)).toEqual(seeded);
  expect(invalidateQueries).not.toHaveBeenCalled();
});

it('refreshes template list on delete when definition detail was not cached', async () => {
  const fetchMock = (global.fetch as jest.Mock)
    .mockResolvedValueOnce(response({ templates: [] }))
    .mockResolvedValueOnce(response(undefined, 204))
    .mockResolvedValueOnce(response({ templates: [] }));
  const { client, removeQueries, invalidateQueries, wrapper } = cacheSetup();
  const templateCacheKey = ['playbook-template', PROJECT, TEMPLATE_KEY] as const;
  client.setQueryData(templateCacheKey, staleTemplate(TEMPLATE_KEY));

  renderHook(() => usePlaybookTemplates(PROJECT, true), { wrapper });
  const hook = renderHook(() => useDeletePlaybookDefinition(PROJECT), { wrapper });
  await act(async () => {
    await hook.result.current.mutateAsync(DEFINITION_ID);
  });

  expect(removeQueries).not.toHaveBeenCalled();
  expect(client.getQueryData(templateCacheKey)).toEqual(staleTemplate(TEMPLATE_KEY));
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['playbook-templates', PROJECT] });
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/playbooks/templates?project=${encodeURIComponent(PROJECT)}`,
      { credentials: 'include' },
    ),
  );
});
