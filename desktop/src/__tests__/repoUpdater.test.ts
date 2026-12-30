import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  defaultGitSpawnRunner,
  type GitSpawnRunner,
} from '../main/services/onboarding/gitRunner';
import {
  GitRepoUpdater,
  UPDATE_MESSAGES,
  type RepoUpdateOutcome,
  type RepoUpdateTarget,
} from '../main/services/onboarding/repoUpdater';

// These tests run the bundled git on local folders. Shallow clone behavior is
// the hard part of the updater, and a fake git would not show it.
jest.setTimeout(120_000);

const tempDirs: string[] = [];

afterAll(async () => {
  for (const dir of tempDirs) {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await defaultGitSpawnRunner(
    ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args],
    cwd,
    { GIT_TERMINAL_PROMPT: '0' },
    new AbortController().signal,
    () => {},
  );
  if (result.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

interface Fixture {
  serverDir: string;
  workDir: string;
  target: RepoUpdateTarget;
}

async function createFixture(): Promise<Fixture> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-updater-'));
  tempDirs.push(root);
  const serverDir = path.join(root, 'server');
  const workDir = path.join(root, 'My Repo');
  fs.mkdirSync(serverDir);
  await git(serverDir, 'init', '-q', '-b', 'main');
  await pushToServer(serverDir, { 'a.txt': 'v1\n', 'b.txt': 'v1\n', '.gitignore': '.env\n' });
  await pushToServer(serverDir, { 'a.txt': 'v2\n' });
  // The file:// form makes git honor --depth for a local folder.
  const remoteUrl = `file:///${serverDir.replace(/\\/g, '/').replace(/^\//, '')}`;
  await git(root, 'clone', '-q', '--depth', '1', '--single-branch', '--branch', 'main', '--', remoteUrl, workDir);
  return {
    serverDir,
    workDir,
    target: {
      repoId: 'r1',
      repoName: 'My Repo',
      localPath: workDir,
      remoteUrl,
      defaultBranch: 'main',
    },
  };
}

async function pushToServer(serverDir: string, files: Record<string, string>): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(serverDir, name), text);
  }
  await git(serverDir, 'add', '-A', '-f');
  await git(serverDir, 'commit', '-qm', 'next');
}

function readWork(fixture: Fixture, name: string): string {
  return fs.readFileSync(path.join(fixture.workDir, name), 'utf8').trim();
}

function update(
  fixture: Fixture,
  options: {
    runGit?: GitSpawnRunner;
    target?: Partial<RepoUpdateTarget>;
    runFileStep?: (work: () => Promise<RepoUpdateOutcome>) => Promise<RepoUpdateOutcome>;
  } = {},
): Promise<RepoUpdateOutcome> {
  return new GitRepoUpdater({ runGit: options.runGit }).updateRepo({
    target: { ...fixture.target, ...options.target },
    signal: new AbortController().signal,
    runFileStep: options.runFileStep ?? ((work) => work()),
  });
}

describe('GitRepoUpdater', () => {
  it('reports a current repo and does not ask to change files', async () => {
    const fixture = await createFixture();
    const runFileStep = jest.fn();

    expect(await update(fixture, { runFileStep })).toEqual({ state: 'current' });
    expect(runFileStep).not.toHaveBeenCalled();
  });

  it('moves a clean shallow clone to each new server version', async () => {
    const fixture = await createFixture();
    await pushToServer(fixture.serverDir, { 'a.txt': 'v3\n', 'new file.txt': 'new\n' });

    expect(await update(fixture)).toEqual({ state: 'updated' });
    expect(readWork(fixture, 'a.txt')).toBe('v3');
    expect(readWork(fixture, 'new file.txt')).toBe('new');
    expect(await git(fixture.workDir, 'status', '--porcelain')).toBe('');
    expect(await git(fixture.workDir, 'rev-parse', 'origin/main')).toBe(
      await git(fixture.serverDir, 'rev-parse', 'HEAD'),
    );

    await pushToServer(fixture.serverDir, { 'a.txt': 'v4\n' });
    expect(await update(fixture)).toEqual({ state: 'updated' });
    expect(readWork(fixture, 'a.txt')).toBe('v4');
  });

  it('pauses for an edit or an untracked file, then updates when they are gone', async () => {
    const fixture = await createFixture();
    await pushToServer(fixture.serverDir, { 'b.txt': 'v3\n' });
    const paused = { state: 'paused', message: UPDATE_MESSAGES.localChanges };

    fs.writeFileSync(path.join(fixture.workDir, 'a.txt'), 'mine\n');
    expect(await update(fixture)).toEqual(paused);
    expect(readWork(fixture, 'a.txt')).toBe('mine');
    expect(readWork(fixture, 'b.txt')).toBe('v1');

    await git(fixture.workDir, 'checkout', '-q', 'a.txt');
    fs.writeFileSync(path.join(fixture.workDir, 'notes.txt'), 'mine\n');
    expect(await update(fixture)).toEqual(paused);

    fs.rmSync(path.join(fixture.workDir, 'notes.txt'));
    expect(await update(fixture)).toEqual({ state: 'updated' });
    expect(readWork(fixture, 'b.txt')).toBe('v3');
  });

  it('pauses for a local commit on every run', async () => {
    const fixture = await createFixture();
    fs.writeFileSync(path.join(fixture.workDir, 'a.txt'), 'mine\n');
    await git(fixture.workDir, 'commit', '-qam', 'local');
    await pushToServer(fixture.serverDir, { 'b.txt': 'v3\n' });

    const paused = { state: 'paused', message: UPDATE_MESSAGES.localChanges };
    expect(await update(fixture)).toEqual(paused);
    expect(await update(fixture)).toEqual(paused);
    expect(readWork(fixture, 'a.txt')).toBe('mine');
  });

  it('pauses on another branch, a detached HEAD, and an unfinished merge', async () => {
    const fixture = await createFixture();
    const otherBranch = { state: 'paused', message: UPDATE_MESSAGES.differentBranch };

    await git(fixture.workDir, 'checkout', '-q', '-b', 'feature');
    expect(await update(fixture)).toEqual(otherBranch);

    await git(fixture.workDir, 'checkout', '-q', '--detach');
    expect(await update(fixture)).toEqual(otherBranch);

    await git(fixture.workDir, 'checkout', '-q', 'main');
    const head = await git(fixture.workDir, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(fixture.workDir, '.git', 'MERGE_HEAD'), `${head}\n`);
    expect(await update(fixture)).toEqual({
      state: 'paused',
      message: UPDATE_MESSAGES.unfinishedGitWork,
    });
  });

  it('applies later when an earlier fetch did not reach the file step', async () => {
    const fixture = await createFixture();
    await pushToServer(fixture.serverDir, { 'a.txt': 'v3\n' });
    await expect(
      update(fixture, { runFileStep: () => Promise.reject(new Error('app closed')) }),
    ).rejects.toThrow('app closed');
    expect(readWork(fixture, 'a.txt')).toBe('v2');

    // The server moves again, so the first fetched commit is never applied.
    await pushToServer(fixture.serverDir, { 'a.txt': 'v4\n' });
    expect(await update(fixture)).toEqual({ state: 'updated' });
    expect(readWork(fixture, 'a.txt')).toBe('v4');
  });

  it('checks again just before files move', async () => {
    const fixture = await createFixture();
    await pushToServer(fixture.serverDir, { 'a.txt': 'v3\n' });

    const outcome = await update(fixture, {
      runFileStep: (work) => {
        fs.writeFileSync(path.join(fixture.workDir, 'b.txt'), 'mine\n');
        return work();
      },
    });

    expect(outcome.state).toBe('paused');
    expect(readWork(fixture, 'a.txt')).toBe('v2');
    expect(readWork(fixture, 'b.txt')).toBe('mine');
  });

  it('keeps an ignored file that the new version would replace', async () => {
    const fixture = await createFixture();
    fs.writeFileSync(path.join(fixture.workDir, '.env'), 'my settings\n');
    await pushToServer(fixture.serverDir, { '.env': 'server settings\n' });

    expect(await update(fixture)).toEqual({
      state: 'paused',
      message: UPDATE_MESSAGES.localChanges,
    });
    expect(readWork(fixture, '.env')).toBe('my settings');
  });

  it('finishes a move that stopped part way', async () => {
    const fixture = await createFixture();
    await pushToServer(fixture.serverDir, {
      'a.txt': 'v3\n',
      'b.txt': 'v3\n',
      'added.txt': 'new\n',
    });
    // Writes some of the new files and then fails, as git does when a file is locked.
    const failingReset: GitSpawnRunner = async (args, cwd, env, signal, onStderrChunk) => {
      if (args.includes('reset')) {
        fs.writeFileSync(path.join(fixture.workDir, 'a.txt'), 'v3\n');
        fs.writeFileSync(path.join(fixture.workDir, 'added.txt'), 'new\n');
        return { exitCode: 128, stdout: '', stderr: "error: unable to unlink old 'b.txt'" };
      }
      return defaultGitSpawnRunner(args, cwd, env, signal, onStderrChunk);
    };

    expect(await update(fixture, { runGit: failingReset })).toMatchObject({
      state: 'failed',
      message: UPDATE_MESSAGES.filesInUse,
    });
    expect((await update(fixture)).state).toBe('current');
    expect(readWork(fixture, 'b.txt')).toBe('v3');
    expect(await git(fixture.workDir, 'status', '--porcelain')).toBe('');
  });

  it('reports a failed check when the server is not reachable', async () => {
    const fixture = await createFixture();
    fs.renameSync(fixture.serverDir, `${fixture.serverDir}-offline`);

    expect(await update(fixture)).toMatchObject({
      state: 'failed',
      message: UPDATE_MESSAGES.checkFailed,
    });
    expect(readWork(fixture, 'a.txt')).toBe('v2');
  });

  it('does not fetch when the folder has another origin or is missing', async () => {
    const fixture = await createFixture();
    const calls: string[][] = [];
    const runGit: GitSpawnRunner = (args, cwd, env, signal, onStderrChunk) => {
      calls.push(args);
      return defaultGitSpawnRunner(args, cwd, env, signal, onStderrChunk);
    };

    expect(
      await update(fixture, { runGit, target: { remoteUrl: 'https://dev.azure.com/o/p/_git/x' } }),
    ).toEqual({ state: 'failed', message: UPDATE_MESSAGES.differentRemote });
    expect(calls).toEqual([['remote', 'get-url', 'origin']]);

    expect(
      await update(fixture, { runGit, target: { localPath: `${fixture.workDir}-gone` } }),
    ).toEqual({ state: 'failed', message: UPDATE_MESSAGES.folderMissing });
    expect(calls).toHaveLength(1);
  });

  it('keeps the sign-in header out of messages and details', async () => {
    const fixture = await createFixture();
    const runGit: GitSpawnRunner = async (args, cwd, env, signal, onStderrChunk) => {
      expect(env.GIT_TERMINAL_PROMPT).toBe('0');
      if (args.includes('fetch')) {
        expect(args.join(' ')).not.toContain('dGVzdA');
        expect(env.GIT_CONFIG_VALUE_0).toBe('Cookie: dGVzdA==');
        return {
          exitCode: 128,
          stdout: '',
          stderr: 'fatal: unable to access the server. Authorization: Basic dGVzdA==',
        };
      }
      return defaultGitSpawnRunner(args, cwd, env, signal, onStderrChunk);
    };

    const outcome = await new GitRepoUpdater({
      authProvider: {
        getGitAuth: async () => ({
          env: { GIT_CONFIG_VALUE_0: 'Cookie: dGVzdA==' },
          secrets: ['dGVzdA=='],
        }),
      },
      runGit,
    }).updateRepo({
      target: fixture.target,
      signal: new AbortController().signal,
      runFileStep: (work) => work(),
    });

    expect(outcome.state).toBe('failed');
    expect(JSON.stringify(outcome)).not.toContain('dGVzdA');
  });
});
