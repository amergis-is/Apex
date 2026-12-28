/**
 * The commit an Agent task reads on the V2 document worker.
 *
 * The worker mounts get_skill_file, list_repo_dir and search_repo_code only when the run names a
 * commit. Without one the agent still finishes, and reports on code it never opened.
 */
import type { SkillProvider } from '../../../shared/types/projectSettings';
import { readRemoteBranchTip, readRemoteDefaultBranchTip } from '../repoCacheService';

export interface PlaybookRepository {
  provider: SkillProvider;
  project: string;
  repo: string;
  branch: string;
}

export interface PlaybookRepositoryPin {
  groundedSha: string;
  /** Tells the agent which code it reads when that is not the configured branch. */
  promptNote?: string;
}

export class PlaybookRepositoryPinError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlaybookRepositoryPinError';
  }
}

/**
 * Uses the commit turn preparation found, then the configured branch, then the default branch.
 * A deleted skill branch is the usual reason for the last one; the App Service mirror already
 * reads the default branch in that case. Throws when no commit can be found.
 */
export async function resolvePlaybookRepositoryPin(
  repository: PlaybookRepository,
  preparedSha: string | undefined,
): Promise<PlaybookRepositoryPin> {
  const prepared = preparedSha?.trim();
  if (prepared) return { groundedSha: prepared };

  const { repo, branch } = repository;
  let fallback: { branch: string; sha: string } | null;
  try {
    const tip = await readRemoteBranchTip(repository);
    if (tip) return { groundedSha: tip };
    fallback = await readRemoteDefaultBranchTip(repository);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[playbook] could not read ${repo}@${branch}: ${reason}`);
    throw new PlaybookRepositoryPinError(
      `Apex could not reach the repository "${repo}" to read branch "${branch}". Retry the step.`,
    );
  }
  if (!fallback) {
    throw new PlaybookRepositoryPinError(
      `Branch "${branch}" does not exist in the repository "${repo}". Set the Skill Branch in Project Settings, then retry the step.`,
    );
  }

  console.warn(`[playbook] ${repo}@${branch} does not exist; reading ${fallback.branch} instead`);
  return {
    groundedSha: fallback.sha,
    promptNote: [
      '## Repository branch',
      '',
      `The branch "${branch}" set for this project does not exist in "${repo}".`,
      `The repository tools (get_skill_file, list_repo_dir, search_repo_code) read the default branch "${fallback.branch}" at commit ${fallback.sha}.`,
      'Name this branch and commit in your report.',
    ].join('\n'),
  };
}
