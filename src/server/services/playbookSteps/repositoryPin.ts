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

const COMMIT_SHA = /^[0-9a-f]{40}$/i;
const BRANCH_NAME = /^[A-Za-z0-9_][A-Za-z0-9_./#+@-]*$/;

function toolsReadNote(source: string): string {
  return [
    '## Repository commit',
    '',
    `The repository tools (get_skill_file, list_repo_dir, search_repo_code) read ${source}.`,
    'They do not show a change that is not in that commit, such as an open pull request. Do not report such a change as missing.',
  ].join('\n');
}

/** The commit or branch the author asked for. It is never replaced by another branch. */
async function requestedPin(repository: PlaybookRepository, ref: string): Promise<PlaybookRepositoryPin> {
  if (COMMIT_SHA.test(ref)) {
    return { groundedSha: ref.toLowerCase(), promptNote: toolsReadNote(`commit ${ref.toLowerCase()}`) };
  }
  const branch = ref.replace(/^refs\/heads\//, '');
  if (!BRANCH_NAME.test(branch) || branch.includes('..')) {
    throw new PlaybookRepositoryPinError(`"${ref}" is not a full commit ID or a branch name. Correct the code version of this step.`);
  }
  let tip: string | null;
  try {
    tip = await readRemoteBranchTip({ ...repository, branch });
  } catch (error) {
    console.warn(`[playbook] could not read ${repository.repo}@${branch}: ${error instanceof Error ? error.message : String(error)}`);
    throw new PlaybookRepositoryPinError(
      `Apex could not reach the repository "${repository.repo}" to read branch "${branch}". Retry the step.`,
    );
  }
  if (!tip) {
    throw new PlaybookRepositoryPinError(
      `Branch "${branch}" does not exist in the repository "${repository.repo}". Correct the code version of this step.`,
    );
  }
  return { groundedSha: tip, promptNote: toolsReadNote(`branch "${branch}" at commit ${tip}`) };
}

/**
 * Uses the commit or branch the step names. Without one, uses the commit turn preparation found, then the configured branch, then the default branch.
 * A deleted skill branch is the usual reason for the last one; the App Service mirror already
 * reads the default branch in that case. Throws when no commit can be found.
 */
export async function resolvePlaybookRepositoryPin(
  repository: PlaybookRepository,
  preparedSha: string | undefined,
  requestedRef?: string,
): Promise<PlaybookRepositoryPin> {
  const requested = requestedRef?.trim();
  if (requested) return requestedPin(repository, requested);

  const prepared = preparedSha?.trim();
  if (prepared) return { groundedSha: prepared, promptNote: toolsReadNote(`commit ${prepared}`) };

  const { repo, branch } = repository;
  let fallback: { branch: string; sha: string } | null;
  try {
    const tip = await readRemoteBranchTip(repository);
    if (tip) return { groundedSha: tip, promptNote: toolsReadNote(`branch "${branch}" at commit ${tip}`) };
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
      'The tools do not show a change that is not in that commit, such as an open pull request. Do not report such a change as missing.',
    ].join('\n'),
  };
}
