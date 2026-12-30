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

/** Sample text, so the chat has something to answer from in a demo. */
const DEMO_SUMMARIES: Record<string, string> = {
  'ai-pilot': 'Apex, an internal tool that teams use to plan work and write product documents with AI help.',
  'apex-docs': 'Guides and how-to pages for people who use Apex.',
  MaxView: 'The MaxView web app that staff use for their daily work.',
  'MaxView.Api': 'The service that MaxView uses to read and save its data.',
};

/**
 * Demo-mode cloner. Demo repos have no clone address, so this cloner only
 * creates a local folder. It lets the full onboarding flow run with no
 * Azure DevOps access and no network.
 */
export class DemoRepoCloner implements RepoCloner {
  /** `stepMs` slows the progress down, so people can see it in a demo. */
  constructor(private readonly stepMs = 0) {}

  async cloneRepo(
    request: RepoCloneRequest,
    onProgress: RepoCloneProgress,
  ): Promise<RepoCloneResult> {
    throwIfAborted(request.signal);
    const state = await checkTargetDir(request.targetDir);

    if (state === 'other' || state === 'git') {
      throw new Error(
        `The folder "${request.repo.name}" already exists with different contents. Pick another folder or remove the old folder.`,
      );
    }

    onProgress(0);
    if (this.stepMs > 0) {
      for (let percent = 10; percent < 100; percent += 10) {
        await new Promise((resolve) => setTimeout(resolve, this.stepMs));
        throwIfAborted(request.signal);
        onProgress(percent);
      }
    }
    await fs.mkdir(request.targetDir, { recursive: true });
    throwIfAborted(request.signal);

    const marker = {
      repoId: request.repo.id,
      repoName: request.repo.name,
      projectName: request.repo.projectName,
      createdAt: new Date().toISOString(),
    };
    await fs.writeFile(
      path.join(request.targetDir, DEMO_CLONE_MARKER),
      JSON.stringify(marker, null, 2),
      'utf8',
    );
    await fs.writeFile(
      path.join(request.targetDir, 'README.md'),
      `# ${request.repo.name}\n\n${DEMO_SUMMARIES[request.repo.name] ?? ''}\n\nSample folder created by Apex Desktop demo mode.\n`,
      'utf8',
    );

    throwIfAborted(request.signal);
    onProgress(100);
    return { localPath: request.targetDir, status: 'demo' };
  }
}
