import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PlaybookDefinitionDetail } from '../../../shared/types/playbook';
import type { PlaybookTemplateDetail } from '../../../shared/types/playbookTemplates';
import { playbookDefinitionKeys } from '../usePlaybookDefinitions';
import {
  useApplyPlaybookTemplate,
  useInstallPlaybookTemplate,
} from '../usePlaybookTemplates';

const PROJECT_A = 'Project A';
const PROJECT_B = 'Project B';
const TEMPLATE_KEY_A = 'core-interview';
const TEMPLATE_KEY_B = 'requirements-pr';
const DEFINITION_ID = 'def-new';

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

function minimalTemplateDetail(
  templateKey: string,
  installState: PlaybookTemplateDetail['installState'],
): PlaybookTemplateDetail {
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
    installState,
    installedDefinitionId: installState === 'not-installed' ? null : DEFINITION_ID,
    installedTemplateVersion: installState === 'update-available' ? 8 : 9,
    stepSummary: ['notify'],
    graph: { nodes: [{ id: 'notify', stepType: 'notify' }], edges: [] },
  };
}

function minimalDefinitionDetail(): PlaybookDefinitionDetail {
  return {
    definition: {
      id: DEFINITION_ID,
      project: PROJECT_A,
      name: 'Copy',
      description: null,
      templateKey: TEMPLATE_KEY_A,
      templateVersion: 9,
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

afterEach(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  global.fetch = jest.fn() as unknown as typeof fetch;
});

it('removes cached update-available template data on successful install', async () => {
  const fetchMock = (global.fetch as jest.Mock).mockResolvedValue(
    response(minimalDefinitionDetail(), 201),
  );
  const { client, removeQueries, invalidateQueries, wrapper } = cacheSetup();
  const staleKey = ['playbook-template', PROJECT_A, TEMPLATE_KEY_A] as const;
  const otherKey = ['playbook-template', PROJECT_B, TEMPLATE_KEY_B] as const;
  client.setQueryData(staleKey, minimalTemplateDetail(TEMPLATE_KEY_A, 'update-available'));
  client.setQueryData(otherKey, minimalTemplateDetail(TEMPLATE_KEY_B, 'update-available'));

  const hook = renderHook(() => useInstallPlaybookTemplate(PROJECT_A), { wrapper });
  await act(async () => {
    await hook.result.current.mutateAsync(TEMPLATE_KEY_A);
  });

  expect(removeQueries).toHaveBeenCalledWith({ queryKey: staleKey });
  expect(client.getQueryData(staleKey)).toBeUndefined();
  expect(client.getQueryData(otherKey)).toEqual(
    minimalTemplateDetail(TEMPLATE_KEY_B, 'update-available'),
  );
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['playbook-templates', PROJECT_A] });
  expect(invalidateQueries).toHaveBeenCalledWith({
    queryKey: playbookDefinitionKeys.list(PROJECT_A),
  });
  expect(fetchMock).toHaveBeenCalledWith(
    `/api/playbooks/templates/${encodeURIComponent(TEMPLATE_KEY_A)}/install`,
    expect.objectContaining({ method: 'POST' }),
  );
});

it('keeps cached update-available data when install fails', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(response({ error: 'Failed' }, 500));
  const { client, invalidateQueries, wrapper } = cacheSetup();
  const staleKey = ['playbook-template', PROJECT_A, TEMPLATE_KEY_A] as const;
  const seeded = minimalTemplateDetail(TEMPLATE_KEY_A, 'update-available');
  client.setQueryData(staleKey, seeded);

  const hook = renderHook(() => useInstallPlaybookTemplate(PROJECT_A), { wrapper });
  await expect(hook.result.current.mutateAsync(TEMPLATE_KEY_A)).rejects.toThrow();
  expect(client.getQueryData(staleKey)).toEqual(seeded);
  expect(invalidateQueries).not.toHaveBeenCalled();
});

it('invalidates definition, template, and template list after successful apply', async () => {
  (global.fetch as jest.Mock).mockResolvedValue(response(minimalDefinitionDetail()));
  const { invalidateQueries, wrapper } = cacheSetup();
  const hook = renderHook(() => useApplyPlaybookTemplate(PROJECT_A, DEFINITION_ID), { wrapper });

  await act(async () => {
    await hook.result.current.mutateAsync({
      templateKey: TEMPLATE_KEY_A,
      templateVersion: 9,
      expectedDraftUpdatedAt: '2026-01-01T00:00:00.000Z',
      confirmed: true,
    });
  });

  expect(invalidateQueries).toHaveBeenCalledWith({
    queryKey: playbookDefinitionKeys.detail(PROJECT_A, DEFINITION_ID),
  });
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['playbook-template', PROJECT_A] });
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['playbook-templates', PROJECT_A] });
});