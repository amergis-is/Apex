import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { OrgProject, OrgRepo } from '../shared/onboarding';
import {
  BundledGitRepoCloner,
  type GitSpawnRunner,
} from '../main/services/onboarding/bundledGitRepoCloner';
import { DemoRepoCloner } from '../main/services/onboarding/demoRepoCloner';
import {
  EnvPatAuthProvider,
  normalizeRemoteUrl,
  parseClonePercent,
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

const PROJECT: OrgProject = { id: 'p1', name: 'My Project' };
const REPO: OrgRepo = {
  id: 'r1',
  name: 'My Repo',
  projectId: 'p1',
  defaultBranch: 'refs/heads/main',
  remoteUrl: 'https://dev.azure.com/org/proj/_git/myrepo',
};

function makeRequest(targetDir: string, signal = new AbortController().signal): RepoCloneRequest {
  return { repo: REPO, project: PROJECT, targetDir, signal };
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
    const calls: Array<{ args: string[]; cwd: string }> = [];
    const runner: GitSpawnRunner = async (args, cwd, _env, _signal, onStderrChunk) => {
      calls.push({ args, cwd });
      onStderrChunk('Receiving objects: 42% (42/100)\nReceiving objects: 100% (100/100)\n');
      await fsp.mkdir(targetDir, { recursive: true });
      await fsp.writeFile(path.join(targetDir, 'file.txt'), 'x', 'utf8');
      return { exitCode: 0, stdout: '', stderr: '' };
    };
    const cloner = new BundledGitRepoCloner({
      authProvider: { getAuthHeader: async () => 'Basic dGVzdA==' },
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
    // The token appears only in the auth header config, never in a URL argument.
    expect(args).toContain(REPO.remoteUrl);
    expect(args.filter((arg) => arg.includes('dev.azure.com'))).toEqual([REPO.remoteUrl]);
    expect(args.join(' ')).toContain('http.extraHeader=Authorization: Basic dGVzdA==');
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
          "fatal: Authentication failed for 'https://user:dGVzdA==@dev.azure.com/org/proj/_git/myrepo' Authorization: Basic dGVzdA==\n",
      };
    };
    const cloner = new BundledGitRepoCloner({
      authProvider: { getAuthHeader: async () => 'Basic dGVzdA==' },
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
      project: PROJECT,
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

  it('parses and clamps clone percent', () => {
    expect(parseClonePercent('Receiving objects: 42% (42/100)')).toBe(42);
    expect(parseClonePercent('Resolving deltas: 100%')).toBe(100);
    expect(parseClonePercent('Cloning into repo...')).toBeNull();
    expect(parseClonePercent('Receiving objects: 150%')).toBe(100);
  });

  it('normalizes remote URLs ignoring credentials and .git suffix', () => {
    expect(normalizeRemoteUrl('https://user:secret@dev.azure.com/org/proj/_git/r.git/')).toBe(
      'https://dev.azure.com/org/proj/_git/r',
    );
  });

  it('reads the PAT auth header from the environment', async () => {
    const withPat = new EnvPatAuthProvider({ APEX_DESKTOP_ADO_PAT: 'pat123' });
    expect(await withPat.getAuthHeader()).toBe(
      `Basic ${Buffer.from(':pat123', 'utf8').toString('base64')}`,
    );
    expect(await new EnvPatAuthProvider({}).getAuthHeader()).toBeNull();
  });
});
