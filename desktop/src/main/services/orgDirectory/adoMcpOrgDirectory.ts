import type {
  DesktopUser,
  OrgProject,
  OrgRepo,
  OrgTeam,
  OrgTeamBundle,
} from '../../../shared/onboarding';
import type { McpToolCaller, McpToolResult } from '../mcp/mcpStdioClient';
import type { OrgDirectory } from './types';

const TEAM_LOOKUP_CONCURRENCY = 4;

type JsonRecord = Record<string, unknown>;

export interface AdoMcpOrgDirectoryDeps {
  /**
   * Fetches the Super Admin team bundles from Apex. Return null (or throw)
   * when bundles are unavailable; the directory then falls back to every
   * ADO team and repository.
   */
  fetchBundles?: () => Promise<OrgTeamBundle[] | null>;
  /** ADO organization bundles must match (case-insensitive). */
  adoOrg?: string;
}

/**
 * Reads org info from the Azure DevOps MCP server (`@azure-devops/mcp`).
 * Tool names and response shapes are parsed defensively. Verify them against the live server.
 *
 * When Super Admin team bundles exist for the user's ADO teams, only those
 * teams appear (under the admin display name) and only the bundle
 * repositories are offered for clone.
 */
export class AdoMcpOrgDirectory implements OrgDirectory {
  private bundlesPromise: Promise<OrgTeamBundle[]> | null = null;

  constructor(
    private readonly mcp: McpToolCaller,
    private readonly deps: AdoMcpOrgDirectoryDeps = {},
  ) {}

  async listMyTeams(_user: DesktopUser): Promise<OrgTeam[]> {
    const projects = toRecords(await this.call('core_list_projects', {})).flatMap(toProject);

    const perProject = await mapWithConcurrency(projects, TEAM_LOOKUP_CONCURRENCY, async (project) => {
      const teams = toRecords(
        await this.call('core_list_project_teams', { project: project.name, mine: true })
      );
      return teams.flatMap((team) => toTeam(team, project));
    });

    const adoTeams = perProject.flat();
    const bundles = await this.loadBundles();
    if (bundles.length === 0) return adoTeams;

    const themed: OrgTeam[] = [];
    for (const team of adoTeams) {
      const bundle = bundles.find((candidate) => this.matchesBundle(candidate, team.projectName));
      if (bundle) {
        themed.push({ ...team, id: `bundle:${bundle.id}`, name: bundle.displayName });
      }
    }
    return themed;
  }

  async listRepos(project: OrgProject): Promise<OrgRepo[]> {
    const bundles = await this.loadBundles();
    const bundle = bundles.find((candidate) => this.matchesBundle(candidate, project.name));
    if (bundle) {
      return bundle.repositories.map((name) => ({
        id: name,
        name,
        projectId: project.id,
        remoteUrl: buildBundleRemoteUrl(bundle, name),
      }));
    }
    const repos = toRecords(await this.call('repo_list_repos_by_project', { project: project.name }));
    return repos.flatMap((repo) => toRepo(repo, project));
  }

  close(): Promise<void> {
    return this.mcp.close();
  }

  private matchesBundle(bundle: OrgTeamBundle, projectName: string): boolean {
    if (bundle.adoProject.toLowerCase() !== projectName.toLowerCase()) return false;
    if (this.deps.adoOrg && bundle.adoOrg.toLowerCase() !== this.deps.adoOrg.toLowerCase()) {
      return false;
    }
    return true;
  }

  /** Fetches bundles once per process. Any failure means "no bundles". */
  private loadBundles(): Promise<OrgTeamBundle[]> {
    if (!this.deps.fetchBundles) return Promise.resolve([]);
    if (!this.bundlesPromise) {
      this.bundlesPromise = this.deps
        .fetchBundles()
        .then((bundles) => bundles ?? [])
        .catch(() => []);
    }
    return this.bundlesPromise;
  }

  private async call(tool: string, args: JsonRecord): Promise<unknown> {
    const result = await this.mcp.callTool(tool, args);
    return parseToolResult(tool, result);
  }
}

function buildBundleRemoteUrl(bundle: OrgTeamBundle, repoName: string): string {
  const org = encodeURIComponent(bundle.adoOrg);
  const project = encodeURIComponent(bundle.adoProject);
  const repo = encodeURIComponent(repoName);
  return `https://dev.azure.com/${org}/${project}/_git/${repo}`;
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

function toTeam(raw: JsonRecord, project: OrgProject): OrgTeam[] {
  const name = str(raw.name);
  if (!name) return [];
  return [
    {
      id: str(raw.id) ?? `${project.id}:${name}`,
      name,
      projectId: project.id,
      projectName: project.name,
      description: str(raw.description),
    },
  ];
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
