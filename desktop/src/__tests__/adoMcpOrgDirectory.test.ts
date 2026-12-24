import type { McpToolCaller, McpToolResult } from '../main/services/mcp/mcpStdioClient';
import { AdoMcpOrgDirectory } from '../main/services/orgDirectory/adoMcpOrgDirectory';
import type { DesktopUser } from '../shared/onboarding';

const user: DesktopUser = {
  id: 'u1',
  displayName: 'Test',
  email: 't@example.com',
  orgName: 'org',
  authMode: 'demo',
};

function textResult(payload: unknown): McpToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
}

function fakeMcp(handlers: Record<string, (args: Record<string, unknown>) => McpToolResult>): McpToolCaller {
  return {
    callTool: async (name, args) => handlers[name](args),
    close: async () => {},
  };
}

describe('AdoMcpOrgDirectory', () => {
  it('lists only teams where the user is a member', async () => {
    const directory = new AdoMcpOrgDirectory(
      fakeMcp({
        core_list_projects: () =>
          textResult({ value: [{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }] }),
        core_list_project_teams: (args) =>
          textResult(
            args.project === 'Alpha'
              ? [{ id: 't1', name: 'Alpha Team', description: 'Alpha work' }]
              : [],
          ),
      })
    );

    const teams = await directory.listMyTeams(user);
    expect(teams).toEqual([
      {
        id: 't1',
        name: 'Alpha Team',
        projectId: 'p1',
        projectName: 'Alpha',
        description: 'Alpha work',
      },
    ]);
  });

  it('maps repos and strips refs/heads from the default branch', async () => {
    const directory = new AdoMcpOrgDirectory(
      fakeMcp({
        repo_list_repos_by_project: () =>
          textResult([{ id: 'r1', name: 'app', defaultBranch: 'refs/heads/main', remoteUrl: 'https://x' }]),
      })
    );

    const repos = await directory.listRepos({ id: 'p1', name: 'Alpha' });
    expect(repos).toEqual([
      { id: 'r1', name: 'app', projectId: 'p1', defaultBranch: 'main', remoteUrl: 'https://x' },
    ]);
  });

  it('throws when the MCP tool reports an error', async () => {
    const directory = new AdoMcpOrgDirectory(
      fakeMcp({
        core_list_projects: () => ({ isError: true, content: [{ type: 'text', text: 'not signed in' }] }),
      })
    );

    await expect(directory.listMyTeams(user)).rejects.toThrow('not signed in');
  });

  it('shows only bundled teams under the admin display name when bundles exist', async () => {
    const directory = new AdoMcpOrgDirectory(
      fakeMcp({
        core_list_projects: () =>
          textResult({ value: [{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }] }),
        core_list_project_teams: (args) =>
          textResult(
            args.project === 'Alpha'
              ? [{ id: 't1', name: 'Alpha Team' }]
              : [{ id: 't2', name: 'Beta Team' }],
          ),
      }),
      {
        adoOrg: 'amergis',
        fetchBundles: async () => [
          {
            id: 'b1',
            displayName: 'Alpha Support',
            adoOrg: 'Amergis',
            adoProject: 'alpha',
            repositories: ['app'],
          },
        ],
      },
    );

    const teams = await directory.listMyTeams(user);
    expect(teams).toEqual([
      { id: 'bundle:b1', name: 'Alpha Support', projectId: 'p1', projectName: 'Alpha', description: undefined },
    ]);
  });

  it('returns bundle repositories with clone URLs without calling the MCP repos tool', async () => {
    const directory = new AdoMcpOrgDirectory(
      fakeMcp({
        repo_list_repos_by_project: () => {
          throw new Error('MCP repos tool must not be called for bundled projects');
        },
      }),
      {
        adoOrg: 'amergis',
        fetchBundles: async () => [
          {
            id: 'b1',
            displayName: 'Alpha Support',
            adoOrg: 'amergis',
            adoProject: 'Alpha',
            repositories: ['app', 'docs site'],
          },
        ],
      },
    );

    const repos = await directory.listRepos({ id: 'p1', name: 'Alpha' });
    expect(repos).toEqual([
      {
        id: 'app',
        name: 'app',
        projectId: 'p1',
        remoteUrl: 'https://dev.azure.com/amergis/Alpha/_git/app',
      },
      {
        id: 'docs site',
        name: 'docs site',
        projectId: 'p1',
        remoteUrl: 'https://dev.azure.com/amergis/Alpha/_git/docs%20site',
      },
    ]);
  });

  it('ignores bundles for another ADO organization', async () => {
    const directory = new AdoMcpOrgDirectory(
      fakeMcp({
        core_list_projects: () => textResult({ value: [{ id: 'p1', name: 'Alpha' }] }),
        core_list_project_teams: () => textResult([{ id: 't1', name: 'Alpha Team' }]),
        repo_list_repos_by_project: () => textResult([{ id: 'r1', name: 'app', remoteUrl: 'https://x' }]),
      }),
      {
        adoOrg: 'amergis',
        fetchBundles: async () => [
          {
            id: 'b1',
            displayName: 'Alpha Support',
            adoOrg: 'other-org',
            adoProject: 'Alpha',
            repositories: ['app'],
          },
        ],
      },
    );

    const teams = await directory.listMyTeams(user);
    expect(teams.map((team) => team.name)).toEqual(['Alpha Team']);
    const repos = await directory.listRepos({ id: 'p1', name: 'Alpha' });
    expect(repos).toEqual([
      { id: 'r1', name: 'app', projectId: 'p1', defaultBranch: undefined, remoteUrl: 'https://x' },
    ]);
  });

  it('falls back to ADO teams and repos when the bundle fetch fails', async () => {
    const directory = new AdoMcpOrgDirectory(
      fakeMcp({
        core_list_projects: () => textResult({ value: [{ id: 'p1', name: 'Alpha' }] }),
        core_list_project_teams: () => textResult([{ id: 't1', name: 'Alpha Team' }]),
        repo_list_repos_by_project: () => textResult([{ id: 'r1', name: 'app', remoteUrl: 'https://x' }]),
      }),
      {
        fetchBundles: async () => {
          throw new Error('offline');
        },
      },
    );

    const teams = await directory.listMyTeams(user);
    expect(teams.map((team) => team.name)).toEqual(['Alpha Team']);
    const repos = await directory.listRepos({ id: 'p1', name: 'Alpha' });
    expect(repos.map((repo) => repo.name)).toEqual(['app']);
  });
});
