/**
 * Asks the repository read service for the project's latest commit when a Playbook run starts, so
 * the code is normally ready before an agent step needs it. A run never waits for this and never
 * fails because of it: a step that starts too soon waits for the commit itself.
 */
import type { PlaybookGraph } from '../../../shared/types/playbook';
import { getSkillConfig } from '../projectSettingsService';
import { readRemoteBranchTip } from '../repoCacheService';
import { isRepositorySyncingError } from '../repoRead/mirrorHydration';
import { RepoServiceReader, resolveRepoReadServiceUrl } from '../repoRead/repoServiceReader';

const AGENT_STEP_TYPES: ReadonlySet<string> = new Set(['cursor-agent', 'interactive-agent']);

export async function prefetchPlaybookRepository(input: {
  project: string;
  graph: PlaybookGraph;
}): Promise<void> {
  const baseUrl = resolveRepoReadServiceUrl();
  if (!baseUrl) return;
  if (!input.graph.nodes.some((node) => AGENT_STEP_TYPES.has(node.stepType))) return;

  try {
    const config = await getSkillConfig(input.project);
    const repo = config?.skillRepo?.trim();
    if (!config || !repo) return;
    const provider = config.skillProvider ?? 'ado';
    const sha = await readRemoteBranchTip({
      provider,
      project: input.project,
      repo,
      branch: config.skillBranch ?? 'main',
    });
    if (!sha) return;
    await new RepoServiceReader({
      baseUrl,
      identity: { provider, project: input.project, repo, sha },
    }).listDir('');
  } catch (error) {
    // "Syncing" means the fetch has started, which is all this call is for.
    if (isRepositorySyncingError(error)) return;
    const message = error instanceof Error ? error.message : String(error);
    console.warn(
      `[playbook] repository prefetch for ${input.project} failed: ${message
        .replace(/\/\/[^/@\s]+@/g, '//***@')
        .slice(0, 300)}`,
    );
  }
}
