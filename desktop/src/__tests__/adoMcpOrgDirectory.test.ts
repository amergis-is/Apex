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
  it('lists only projects where the user is on a team', async () => {
    const directory = new AdoMcpOrgDirectory(
      fakeMcp({
        core_list_projects: () =>
          textResult({ value: [{ id: 'p1', name: 'Alpha' }, { id: 'p2', name: 'Beta' }] }),
        core_list_project_teams: (args) =>
          textResult(args.project === 'Alpha' ? [{ id: 't1', name: 'Alpha Team' }] : []),
      })
    );

    const projects = await directory.listMyProjects(user);
    expect(projects.map((project) => project.name)).toEqual(['Alpha']);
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

    await expect(directory.listMyProjects(user)).rejects.toThrow('not signed in');
  });
});
