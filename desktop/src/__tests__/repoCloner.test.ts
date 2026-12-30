import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { OrgRepo } from '../shared/onboarding';
import {
  BundledGitRepoCloner,
  type GitSpawnRunner,
} from '../main/services/onboarding/bundledGitRepoCloner';
import { plainGitDetail } from '../main/services/onboarding/gitRunner';
import { DemoRepoCloner } from '../main/services/onboarding/demoRepoCloner';
import {
  normalizeRemoteUrl,
  parseCloneProgress,
  toSafeFolderName,
  type RepoCloneRequest,
} from '../main/services/onboarding/repoCloner';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  for (const dir of tempDirs) {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

const REPO: OrgRepo = {
  id: 'r1',
  name: 'My Repo',
  projectName: 'My Project',
  defaultBranch: 'refs/heads/main',
  remoteUrl: 'https://dev.azure.com/org/proj/_git/myrepo',
};

function makeRequest(targetDir: string, signal = new AbortController().signal): RepoCloneRequest {
  return { repo: REPO, targetDir, signal };
}

describe('DemoRepoCloner', () => {
  it('creates a demo folder with a marker and reports progress', async () => {
    const parent = makeTempDir('apex-demo-clone-');
    const targetDir = path.join(parent, 'My Repo');
    const progress: number[] = [];

    const result = await new DemoRepoCloner().cloneRepo(makeRequest(targetDir), (percent) => {
      progress.push(percent);
    });

    expect(result).toEqual({ localPath: targetDir, status: 'demo' });
    expect(progress).toEqual([0, 100]);
    expect(fs.existsSync(path.join(targetDir, '.apex-demo.json'))).toBe(true);
    expect(fs.readFileSync(path.join(targetDir, 'README.md'), 'utf8')).toContain('My Repo');

    const again = await new DemoRepoCloner().cloneRepo(makeRequest(targetDir), () => {});
    expect(again.status).toBe('demo');
  });

  it('refuses a folder with other contents', async () => {
    const parent = makeTempDir('apex-demo-clone-full-');
    const targetDir = path.join(parent, 'My Repo');
    await fsp.mkdir(targetDir, { recursive: true });
    await fsp.writeFile(path.join(targetDir, 'keep.txt'), 'keep', 'utf8');

    await expect(
      new DemoRepoCloner().cloneRepo(makeRequest(targetDir), () => {}),
    ).rejects.toThrow('already exists with different contents');
    expect(fs.existsSync(path.join(targetDir, 'keep.txt'))).toBe(true);
  });
});

describe('BundledGitRepoCloner', () => {
  it('clones shallow with bundled git and keeps the token out of the remote URL', async () => {
    const parent = makeTempDir('apex-git-clone-');
    const targetDir = path.join(parent, 'My Repo');
    const calls: Array<{ args: string[]; cwd: string; env: unknown }> = [];
    const runner: GitSpawnRunner = async (args, cwd, env, _signal, onStderrChunk) => {
      calls.push({ args, cwd, env });
      onStderrChunk('Receiving objects: 42% (42/100)\nReceiving objects: 100% (100/100)\n');
      await fsp.mkdir(targetDir, { recursive: true });
      await fsp.writeFile(path.join(targetDir, 'file.txt'), 'x', 'utf8');
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    const cloner = new BundledGitRepoCloner({
      authProvider: {
        getGitAuth: async () => ({
          env: { GIT_CONFIG_VALUE_0: 'Cookie: dGVzdA==' },
          secrets: ['dGVzdA=='],
        }),
      },
      runGit: runner,
    });
    const progress: number[] = [];

    const result = await cloner.cloneRepo(makeRequest(targetDir), (percent) => {
      progress.push(percent);
    });

    expect(result.status).toBe('cloned');
    expect(progress).toEqual([0, 42, 100]);
    expect(calls).toHaveLength(1);
    const { args, cwd } = calls[0];
    expect(cwd).toBe(parent);
    expect(args).toContain('--depth');
    expect(args).toContain('1');
    expect(args).toContain('--single-branch');
    expect(args[args.indexOf('--branch') + 1]).toBe('main');
    // The session goes to git in the environment, never on the command line.
    expect(args).toContain(REPO.remoteUrl);
    expect(args.filter((arg) => arg.includes('dev.azure.com'))).toEqual([REPO.remoteUrl]);
    expect(args.join(' ')).not.toContain('dGVzdA');
    expect(calls[0].env).toMatchObject({ GIT_CONFIG_VALUE_0: 'Cookie: dGVzdA==' });
  });

  it('sanitizes secrets from git errors and removes the partial folder', async () => {
    const parent = makeTempDir('apex-git-clone-fail-');
    const targetDir = path.join(parent, 'My Repo');
    const runner: GitSpawnRunner = async () => {
      await fsp.mkdir(targetDir, { recursive: true });
      await fsp.writeFile(path.join(targetDir, 'partial.txt'), 'partial', 'utf8');
      return {
        exitCode: 128,
        stdout: '',
        stderr:
          "fatal: unable to access 'https://user:dGVzdA==@dev.azure.com/org/proj/_git/myrepo' Authorization: Basic dGVzdA==\n",
      };
    };
    const cloner = new BundledGitRepoCloner({
      authProvider: {
        getGitAuth: async () => ({
          env: { GIT_CONFIG_VALUE_0: 'Cookie: dGVzdA==' },
          secrets: ['dGVzdA=='],
        }),
      },
      runGit: runner,
    });

    let message = '';
    try {
      await cloner.cloneRepo(makeRequest(targetDir), () => {});
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }

    expect(message).toContain('could not download');
    expect(message).not.toContain('dGVzdA');
    expect(message).not.toContain('user:');
    expect(fs.existsSync(targetDir)).toBe(false);
  });

  it('detects an existing git folder with the same remote', async () => {
    const parent = makeTempDir('apex-git-clone-existing-');
    const targetDir = path.join(parent, 'My Repo');
    await fsp.mkdir(path.join(targetDir, '.git'), { recursive: true });
    const runner: GitSpawnRunner = async (args) => {
      expect(args).toEqual(['remote', 'get-url', 'origin']);
      return { exitCode: 0, stdout: `${REPO.remoteUrl}\n`, stderr: '' };
    };

    const result = await new BundledGitRepoCloner({ runGit: runner }).cloneRepo(
      makeRequest(targetDir),
      () => {},
    );
    expect(result.status).toBe('existing');
  });

  it('removes a half download that was left when the app closed', async () => {
    const parent = makeTempDir('apex-git-clone-half-');
    const targetDir = path.join(parent, 'My Repo');
    await fsp.mkdir(path.join(targetDir, '.git'), { recursive: true });
    await fsp.writeFile(`${targetDir}.apex-download`, '', 'utf8');
    const runner: GitSpawnRunner = async (args) => {
      expect(args[0]).toBe('clone');
      expect(fs.existsSync(targetDir)).toBe(false);
      return { exitCode: 0, stdout: '', stderr: '' };
    };

    const result = await new BundledGitRepoCloner({ runGit: runner }).cloneRepo(
      makeRequest(targetDir),
      () => {},
    );
    expect(result.status).toBe('cloned');
    expect(fs.existsSync(`${targetDir}.apex-download`)).toBe(false);
  });

  it('refuses folders with different contents without running clone', async () => {
    const parent = makeTempDir('apex-git-clone-other-');
    const targetDir = path.join(parent, 'My Repo');
    await fsp.mkdir(targetDir, { recursive: true });
    await fsp.writeFile(path.join(targetDir, 'keep.txt'), 'keep', 'utf8');
    let calls = 0;
    const runner: GitSpawnRunner = async () => {
      calls += 1;
      return { exitCode: 0, stdout: '', stderr: '' };
    };

    await expect(
      new BundledGitRepoCloner({ runGit: runner }).cloneRepo(makeRequest(targetDir), () => {}),
    ).rejects.toThrow('already exists with different contents');
    expect(calls).toBe(0);
  });

  it('throws AbortError on cancel and removes the partial folder', async () => {
    const parent = makeTempDir('apex-git-clone-abort-');
    const targetDir = path.join(parent, 'My Repo');
    const controller = new AbortController();
    const runner: GitSpawnRunner = async (_args, _cwd, _env, signal) => {
      await fsp.mkdir(targetDir, { recursive: true });
      await fsp.writeFile(path.join(targetDir, 'partial.txt'), 'partial', 'utf8');
      return new Promise((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => reject(new Error('killed')),
          { once: true },
        );
      });
    };
    const cloner = new BundledGitRepoCloner({ runGit: runner });

    const cloning = cloner.cloneRepo(makeRequest(targetDir, controller.signal), () => {});
    controller.abort();

    await expect(cloning).rejects.toMatchObject({ name: 'AbortError' });
    expect(fs.existsSync(targetDir)).toBe(false);
  });

  it('fails clearly when the repo has no clone address', async () => {
    const parent = makeTempDir('apex-git-clone-nourl-');
    const targetDir = path.join(parent, 'My Repo');
    const request: RepoCloneRequest = {
      repo: { ...REPO, remoteUrl: undefined },
      targetDir,
      signal: new AbortController().signal,
    };

    await expect(new BundledGitRepoCloner().cloneRepo(request, () => {})).rejects.toThrow(
      'no clone address',
    );
  });
});

describe('clone helpers', () => {
  it('builds safe folder names', () => {
    expect(toSafeFolderName('My Repo')).toBe('My Repo');
    expect(toSafeFolderName('a/b:c*')).toBe('a-b-c-');
    expect(toSafeFolderName('...')).toBe('folder');
    expect(toSafeFolderName('../evil')).toBe('..-evil');
  });

  it('turns git progress into one bar and a plain sentence', () => {
    expect(
      parseCloneProgress(
        'Receiving objects:  10% (10/100)\rReceiving objects:  40% (40/100), 12.50 MiB | 3.10 MiB/s\r',
      ),
    ).toEqual({ percent: 34, detail: 'Downloading: 12.50 MB so far, 3.10 MB/s' });
    expect(parseCloneProgress('Updating files: 100% (2000/2000), done.')).toEqual({
      percent: 99,
      detail: 'Saving files: 2,000 of 2,000',
    });
    expect(parseCloneProgress('Cloning into repo...')).toBeNull();
  });

  it('shows the git error, not the progress before it', () => {
    const text = 'Cloning into x...\nReceiving objects:  21% (21/100)\rfatal: early EOF\n';
    expect(plainGitDetail(text, [])).toBe('fatal: early EOF');
  });

  it('normalizes remote URLs ignoring credentials and .git suffix', () => {
    expect(normalizeRemoteUrl('https://user:secret@dev.azure.com/org/proj/_git/r.git/')).toBe(
      'https://dev.azure.com/org/proj/_git/r',
    );
  });
});
