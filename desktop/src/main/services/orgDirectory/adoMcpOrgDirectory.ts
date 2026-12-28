import type { DesktopUser, OrgProject, OrgRepo } from '../../../shared/onboarding';
import type { McpToolCaller, McpToolResult } from '../mcp/mcpStdioClient';
import type { OrgDirectory } from './types';

const TEAM_LOOKUP_CONCURRENCY = 4;

type JsonRecord = Record<string, unknown>;

/**
 * Reads org info from the Azure DevOps MCP server (`@azure-devops/mcp`).
 * Tool names and response shapes are parsed defensively. Verify them against the live server.
 */
export class AdoMcpOrgDirectory implements OrgDirectory {
  constructor(private readonly mcp: McpToolCaller) {}

  async listMyProjects(_user: DesktopUser): Promise<OrgProject[]> {
    const projects = toRecords(await this.call('core_list_projects', {})).flatMap(toProject);

    const mine = await mapWithConcurrency(projects, TEAM_LOOKUP_CONCURRENCY, async (project) => {
      const teams = toRecords(
        await this.call('core_list_project_teams', { project: project.name, mine: true })
      );
      return teams.length > 0 ? project : null;
    });

    return mine.filter((project): project is OrgProject => project !== null);
  }

  async listRepos(project: OrgProject): Promise<OrgRepo[]> {
    const repos = toRecords(await this.call('repo_list_repos_by_project', { project: project.name }));
    return repos.flatMap((repo) => toRepo(repo, project));
  }

  close(): Promise<void> {
    return this.mcp.close();
  }

  private async call(tool: string, args: JsonRecord): Promise<unknown> {
    const result = await this.mcp.callTool(tool, args);
    return parseToolResult(tool, result);
  }
}

function parseToolResult(tool: string, result: McpToolResult): unknown {
  const text = (result.content ?? [])
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text as string)
    .join('\n')
    .trim();

  if (result.isError) {
    throw new Error(`MCP tool "${tool}" failed: ${text || 'no error text'}`);
  }
  if (!text) return [];
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`MCP tool "${tool}" returned text that is not JSON`);
  }
}

/** Accepts `[...]`, `{ value: [...] }`, or `{ items: [...] }`. */
function toRecords(payload: unknown): JsonRecord[] {
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.value)
      ? payload.value
      : isRecord(payload) && Array.isArray(payload.items)
        ? payload.items
        : [];
  return list.filter(isRecord);
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function toProject(raw: JsonRecord): OrgProject[] {
  const id = str(raw.id);
  const name = str(raw.name);
  if (!id || !name) return [];
  return [{ id, name, description: str(raw.description) }];
}

function toRepo(raw: JsonRecord, project: OrgProject): OrgRepo[] {
  const id = str(raw.id);
  const name = str(raw.name);
  if (!id || !name) return [];
  const branch = str(raw.defaultBranch)?.replace(/^refs\/heads\//, '');
  return [
    {
      id,
      name,
      projectId: project.id,
      defaultBranch: branch,
      remoteUrl: str(raw.remoteUrl) ?? str(raw.webUrl),
    },
  ];
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}
