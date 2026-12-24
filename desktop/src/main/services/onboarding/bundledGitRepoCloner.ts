import fs from 'node:fs/promises';
import path from 'node:path';
import {
  defaultGitSpawnRunner,
  plainGitDetail,
  readGitAuth,
  type GitRunResult,
  type GitSpawnRunner,
} from './gitRunner';
import {
  checkTargetDir,
  normalizeRemoteUrl,
  parseClonePercent,
  throwIfAborted,
  type RepoCloner,
  type RepoCloneAuthProvider,
  type RepoCloneProgress,
  type RepoCloneRequest,
  type RepoCloneResult,
} from './repoCloner';

export type { GitRunResult, GitSpawnRunner } from './gitRunner';

export interface BundledGitRepoClonerDeps {
  authProvider?: RepoCloneAuthProvider;
  runGit?: GitSpawnRunner;
}

/**
 * Production cloner. Uses the git binary bundled by dugite, so the user
 * installs no git tool and manages no SSH keys. HTTPS only.
 * The clone is shallow (latest revision, one branch). That is enough for
 * local agent chat and keeps the first download fast.
 */
export class BundledGitRepoCloner implements RepoCloner {
  private readonly runGit: GitSpawnRunner;
  private readonly authProvider?: RepoCloneAuthProvider;

  constructor(deps: BundledGitRepoClonerDeps = {}) {
    this.runGit = deps.runGit ?? defaultGitSpawnRunner;
    this.authProvider = deps.authProvider;
  }

  async cloneRepo(
    request: RepoCloneRequest,
    onProgress: RepoCloneProgress,
  ): Promise<RepoCloneResult> {
    throwIfAborted(request.signal);
    const { repo, targetDir, signal } = request;

    const remoteUrl = repo.remoteUrl?.trim();
    if (!remoteUrl) {
      throw new Error(
        `Apex has no clone address for "${repo.name}". Pick another repo or sign in again.`,
      );
    }

    const state = await checkTargetDir(targetDir);
    if (state === 'git') {
      const existing = await this.readsSameRemote(targetDir, remoteUrl, signal);
      if (existing) {
        onProgress(100);
        return { localPath: targetDir, status: 'existing' };
      }
      throw differentContentsError(repo.name);
    }
    if (state === 'other' || state === 'demo') {
      throw differentContentsError(repo.name);
    }

    // A missing or empty folder holds no user files, so a failed clone may remove it.
    // This stops a retry from treating a partial clone as a finished git folder.
    const ownedTarget = state === 'missing' || state === 'empty';
    const parentDir = path.dirname(targetDir);
    await fs.mkdir(parentDir, { recursive: true });
    throwIfAborted(signal);

    const { args: authArgs, secrets } = await readGitAuth(this.authProvider);
    const branch = repo.defaultBranch?.replace(/^refs\/heads\//, '');

    const args: string[] = [...authArgs];
    args.push('clone', '--progress', '--depth', '1', '--single-branch');
    if (branch) args.push('--branch', branch);
    args.push('--', remoteUrl, targetDir);

    let lastPercent = -1;
    const report = (percent: number): void => {
      if (percent === lastPercent) return;
      lastPercent = percent;
      onProgress(percent);
    };
    report(0);

    let result: GitRunResult;
    try {
      result = await this.runGit(
        args,
        parentDir,
        { GIT_TERMINAL_PROMPT: '0' },
        signal,
        (chunk) => {
          const percent = parseClonePercent(chunk);
          if (percent !== null) report(Math.max(lastPercent, percent));
        },
      );
    } catch (error) {
      if (ownedTarget) await removeFolder(targetDir);
      if (signal.aborted) throwIfAborted(signal);
      throw new Error(
        `Apex could not download "${repo.name}". ${plainGitDetail(String(error), secrets)}`,
      );
    }

    if (signal.aborted) {
      if (ownedTarget) await removeFolder(targetDir);
      throwIfAborted(signal);
    }

    if (result.exitCode !== 0) {
      if (ownedTarget) await removeFolder(targetDir);
      throw new Error(
        `Apex could not download "${repo.name}". ${plainGitDetail(result.stderr, secrets)}`,
      );
    }

    report(100);
    return { localPath: targetDir, status: 'cloned' };
  }

  private async readsSameRemote(
    targetDir: string,
    remoteUrl: string,
    signal: AbortSignal,
  ): Promise<boolean> {
    try {
      const result = await this.runGit(
        ['remote', 'get-url', 'origin'],
        targetDir,
        { GIT_TERMINAL_PROMPT: '0' },
        signal,
        () => {},
      );
      if (result.exitCode !== 0) return false;
      return normalizeRemoteUrl(result.stdout) === normalizeRemoteUrl(remoteUrl);
    } catch {
      return false;
    }
  }
}

function differentContentsError(repoName: string): Error {
  return new Error(
    `The folder "${repoName}" already exists with different contents. Pick another folder or remove the old folder.`,
  );
}

/** Removes a partial clone folder that this cloner created. Never touches other folders. */
async function removeFolder(targetDir: string): Promise<void> {
  const resolved = path.resolve(targetDir);
  if (!path.basename(resolved)) return;
  await fs.rm(resolved, { recursive: true, force: true }).catch(() => {});
}
