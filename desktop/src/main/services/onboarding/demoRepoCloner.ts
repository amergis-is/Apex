import fs from 'node:fs/promises';
import path from 'node:path';
import {
  checkTargetDir,
  DEMO_CLONE_MARKER,
  throwIfAborted,
  type RepoCloner,
  type RepoCloneRequest,
  type RepoCloneResult,
  type RepoCloneProgress,
} from './repoCloner';

/**
 * Demo-mode cloner. Demo repos have no clone address, so this cloner only
 * creates a local folder. It lets the full onboarding flow run with no
 * Azure DevOps access and no network.
 */
export class DemoRepoCloner implements RepoCloner {
  async cloneRepo(
    request: RepoCloneRequest,
    onProgress: RepoCloneProgress,
  ): Promise<RepoCloneResult> {
    throwIfAborted(request.signal);
    const state = await checkTargetDir(request.targetDir);

    if (state === 'demo') {
      onProgress(100);
      return { localPath: request.targetDir, status: 'demo' };
    }
    if (state === 'other' || state === 'git') {
      throw new Error(
        `The folder "${request.repo.name}" already exists with different contents. Pick another folder or remove the old folder.`,
      );
    }

    onProgress(0);
    await fs.mkdir(request.targetDir, { recursive: true });
    throwIfAborted(request.signal);

    const marker = {
      repoId: request.repo.id,
      repoName: request.repo.name,
      projectId: request.project.id,
      projectName: request.project.name,
      createdAt: new Date().toISOString(),
    };
    await fs.writeFile(
      path.join(request.targetDir, DEMO_CLONE_MARKER),
      JSON.stringify(marker, null, 2),
      'utf8',
    );
    await fs.writeFile(
      path.join(request.targetDir, 'README.md'),
      `# ${request.repo.name}\n\nDemo clone created by Apex Desktop onboarding.\n`,
      'utf8',
    );

    throwIfAborted(request.signal);
    onProgress(100);
    return { localPath: request.targetDir, status: 'demo' };
  }
}
