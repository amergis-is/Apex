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
  throwIfAborted,
  type GitAuth,
  type RepoCloneAuthProvider,
} from './repoCloner';

export interface RepoUpdateTarget {
  repoId: string;
  repoName: string;
  localPath: string;
  remoteUrl?: string;
  defaultBranch?: string;
}

export interface RepoUpdateOutcome {
  state: 'current' | 'updated' | 'paused' | 'failed';
  /** Plain text for the Workspace menu. Set for `paused` and `failed`. */
  message?: string;
  /** Git output for the log, with secrets removed. Never sent to the UI. */
  detail?: string;
}

export interface RepoUpdateRequest {
  target: RepoUpdateTarget;
  /** Stops the checks and the fetch. A running file step always finishes. */
  signal: AbortSignal;
  /** Runs the step that changes files. The caller keeps it apart from chat turns. */
  runFileStep: (work: () => Promise<RepoUpdateOutcome>) => Promise<RepoUpdateOutcome>;
}

/** Brings one cloned repo to the latest server version without touching user work. */
export interface RepoUpdater {
  updateRepo(request: RepoUpdateRequest): Promise<RepoUpdateOutcome>;
}

export const UPDATE_MESSAGES = {
  localChanges: 'Update paused: you have local changes',
  differentBranch: 'Update paused: this folder is on a different branch',
  unfinishedGitWork: 'Update paused: a merge or rebase is not finished in this folder',
  checkFailed: 'Could not check for updates. Apex will try again later.',
  moveFailed: 'Could not update the files. Apex will try again later.',
  filesInUse: 'Some files are in use. Close them, then select Update now.',
  folderMissing: 'The project folder is missing or is not a saved project.',
  differentRemote: 'This folder is linked to a different project, so Apex did not update it.',
} as const;

/**
 * Private refs in each clone. The fetch writes only to INCOMING_REF, so
 * `origin/<branch>` still names the version the files came from until the
 * files have moved.
 */
const INCOMING_REF = 'refs/apex/incoming';
/** The last server commit that HEAD was seen on. */
const BASE_REF = 'refs/apex/base';
/** Set while files move. Still set later only if the move stopped part way. */
const MOVING_REF = 'refs/apex/moving';

const FETCH_TIMEOUT_MS = 10 * 60_000;
/** Keeps command lines below the Windows length limit. */
const PATHS_PER_COMMAND = 50;

const UNFINISHED_WORK_FILES = [
  'MERGE_HEAD',
  'CHERRY_PICK_HEAD',
  'REVERT_HEAD',
  'BISECT_LOG',
  'rebase-merge',
  'rebase-apply',
  'sequencer',
];

interface RepoContext {
  target: RepoUpdateTarget;
  auth: GitAuth;
  /** Runs git and returns the result, also for a non-zero exit code. */
  run: (
    args: string[],
    signal?: AbortSignal,
    extraEnv?: Record<string, string>,
  ) => Promise<GitRunResult>;
  /** Runs git and returns stdout. Throws for a non-zero exit code. */
  read: (args: string[]) => Promise<string>;
}

interface RepoStatus {
  head: string;
  /** Null when HEAD is detached. */
  branch: string | null;
  upstream: string | null;
  /** Changed or untracked paths. Ignored files are not in this list. */
  tracked: string[];
  untracked: string[];
  /** True when an entry is a conflict, a rename, or staged and edited again. */
  hasComplexEntry: boolean;
}

type Inspection =
  | { kind: 'ready'; head: string; branch: string }
  | { kind: 'unfinished-move'; movingTo: string; branch: string; status: RepoStatus }
  | { kind: 'stop'; outcome: RepoUpdateOutcome };

export interface GitRepoUpdaterDeps {
  authProvider?: RepoCloneAuthProvider;
  runGit?: GitSpawnRunner;
}

/**
 * Updates shallow clones with the bundled git.
 *
 * A depth 1 fetch brings a commit with no shared history, so `merge --ff-only`
 * and ahead/behind counts do not work. This class compares HEAD with known
 * server commits instead, and moves files with `git reset --keep`, which
 * stops if it would overwrite a local change.
 */
export class GitRepoUpdater implements RepoUpdater {
  private readonly runGit: GitSpawnRunner;
  private readonly authProvider?: RepoCloneAuthProvider;

  constructor(deps: GitRepoUpdaterDeps = {}) {
    this.runGit = deps.runGit ?? defaultGitSpawnRunner;
    this.authProvider = deps.authProvider;
  }

  async updateRepo(request: RepoUpdateRequest): Promise<RepoUpdateOutcome> {
    const { target, signal, runFileStep } = request;
    throwIfAborted(signal);

    // Without its own `.git`, git would search the parent folders for a repo.
    if ((await checkTargetDir(target.localPath)) !== 'git') {
      return { state: 'failed', message: UPDATE_MESSAGES.folderMissing };
    }

    const ctx = this.createContext(target, await readGitAuth(this.authProvider), signal);
    const origin = await ctx.run(['remote', 'get-url', 'origin']);
    throwIfAborted(signal);
    if (
      !target.remoteUrl ||
      origin.exitCode !== 0 ||
      normalizeRemoteUrl(origin.stdout) !== normalizeRemoteUrl(target.remoteUrl)
    ) {
      return { state: 'failed', message: UPDATE_MESSAGES.differentRemote };
    }

    let inspection = await this.inspect(ctx);
    if (inspection.kind === 'unfinished-move') {
      const finished = await runFileStep(() => this.finishMove(this.withoutAbort(ctx)));
      if (finished.state !== 'updated') return finished;
      inspection = await this.inspect(ctx);
    }
    if (inspection.kind === 'stop') return inspection.outcome;
    if (inspection.kind !== 'ready') {
      return { state: 'failed', message: UPDATE_MESSAGES.moveFailed };
    }

    await ctx.read(['update-ref', BASE_REF, inspection.head]);
    const fetchError = await this.fetchLatest(ctx, inspection.branch, signal);
    throwIfAborted(signal);
    if (fetchError) return fetchError;

    const incoming = (await ctx.read(['rev-parse', '--verify', INCOMING_REF])).trim();
    if (incoming === inspection.head) {
      await this.recordServerCommit(ctx, inspection.branch, incoming);
      return { state: 'current' };
    }
    return runFileStep(() => this.moveFiles(this.withoutAbort(ctx), incoming));
  }

  private createContext(
    target: RepoUpdateTarget,
    auth: GitAuth,
    signal: AbortSignal,
  ): RepoContext {
    const env = {
      GIT_TERMINAL_PROMPT: '0',
      // A background check must never open a sign-in window.
      GCM_INTERACTIVE: 'never',
      GIT_ASKPASS: '',
      // `git status` must not take the index lock from the user's own git commands.
      GIT_OPTIONAL_LOCKS: '0',
      // Apex forwards no Git LFS files, so LFS must not try to download them.
      GIT_LFS_SKIP_SMUDGE: '1',
      GIT_CEILING_DIRECTORIES: path.dirname(target.localPath),
    };
    const run: RepoContext['run'] = (args, runSignal = signal, extraEnv = {}) =>
      this.runGit(args, target.localPath, { ...env, ...extraEnv }, runSignal, () => {});
    const read = async (args: string[]): Promise<string> => {
      const result = await run(args);
      throwIfAborted(signal);
      if (result.exitCode !== 0) {
        throw new Error(plainGitDetail(result.stderr, auth.secrets));
      }
      return result.stdout;
    };
    return { target, auth, run, read };
  }

  /** The file step must not stop part way, so its git commands ignore the caller's signal. */
  private withoutAbort(ctx: RepoContext): RepoContext {
    return this.createContext(ctx.target, ctx.auth, new AbortController().signal);
  }

  private async fetchLatest(
    ctx: RepoContext,
    branch: string,
    signal: AbortSignal,
  ): Promise<RepoUpdateOutcome | null> {
    // A folder the user cloned with full history keeps that history.
    const shallow =
      (await ctx.read(['rev-parse', '--is-shallow-repository'])).trim() === 'true';
    const result = await ctx.run(
      [
        '-c',
        'http.lowSpeedLimit=1000',
        '-c',
        'http.lowSpeedTime=60',
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-prune',
        '--no-recurse-submodules',
        '--no-write-fetch-head',
        '--no-auto-maintenance',
        // An empty refmap stops git from also moving `origin/<branch>`.
        '--refmap=',
        ...(shallow ? ['--depth', '1'] : []),
        'origin',
        `+refs/heads/${branch}:${INCOMING_REF}`,
      ],
      AbortSignal.any([signal, AbortSignal.timeout(FETCH_TIMEOUT_MS)]),
      ctx.auth.env,
    );
    if (result.exitCode === 0) return null;
    return {
      state: 'failed',
      message: UPDATE_MESSAGES.checkFailed,
      detail: plainGitDetail(result.stderr, ctx.auth.secrets),
    };
  }

  /** Decides if the folder holds only server content. Changes nothing. */
  private async inspect(ctx: RepoContext): Promise<Inspection> {
    const gitDir = (await ctx.read(['rev-parse', '--absolute-git-dir'])).trim();
    for (const name of UNFINISHED_WORK_FILES) {
      if (await pathExists(path.join(gitDir, name))) {
        return stop('paused', UPDATE_MESSAGES.unfinishedGitWork);
      }
    }

    const status = parseStatus(
      await ctx.read([
        'status',
        '--porcelain=v2',
        '--branch',
        '--untracked-files=all',
        '--ignore-submodules=none',
        '-z',
      ]),
    );
    const branch = await this.resolveBranch(ctx, status);
    if (!branch) return stop('failed', UPDATE_MESSAGES.checkFailed);
    if (status.branch !== branch) return stop('paused', UPDATE_MESSAGES.differentBranch);

    const trackingRef = `refs/remotes/origin/${branch}`;
    const refs = parseRefs(
      await ctx.read([
        'for-each-ref',
        '--format=%(refname) %(objectname)',
        'refs/apex',
        trackingRef,
      ]),
    );
    if (!(await this.isServerCommit(ctx, status.head, refs, trackingRef))) {
      return stop('paused', UPDATE_MESSAGES.localChanges);
    }

    if (isClean(status)) return { kind: 'ready', head: status.head, branch };

    const movingTo = refs.get(MOVING_REF);
    if (movingTo && (await this.changesMatchCommit(ctx, status, movingTo))) {
      return { kind: 'unfinished-move', movingTo, branch, status };
    }
    return stop('paused', UPDATE_MESSAGES.localChanges);
  }

  private async resolveBranch(ctx: RepoContext, status: RepoStatus): Promise<string | null> {
    const known = ctx.target.defaultBranch?.replace(/^refs\/heads\//, '').trim();
    if (known) return known;
    const originHead = await ctx.run(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD']);
    if (originHead.exitCode === 0) {
      return originHead.stdout.trim().replace(/^refs\/remotes\/origin\//, '');
    }
    return status.upstream?.startsWith('origin/') ? status.upstream.slice('origin/'.length) : null;
  }

  /**
   * True when HEAD is a commit that came from the server. Any other HEAD is a
   * local commit. BASE_REF and INCOMING_REF cover an app that closed between
   * two steps, and a user who ran `git fetch` without `git pull`.
   */
  private async isServerCommit(
    ctx: RepoContext,
    head: string,
    refs: Map<string, string>,
    trackingRef: string,
  ): Promise<boolean> {
    if ([trackingRef, BASE_REF, INCOMING_REF].some((ref) => refs.get(ref) === head)) return true;
    if (!refs.has(trackingRef)) return false;
    // Works when the history is there. In a shallow clone it can only say "no" too often.
    const ancestor = await ctx.run(['merge-base', '--is-ancestor', head, trackingRef]);
    return ancestor.exitCode === 0;
  }

  private async moveFiles(ctx: RepoContext, commit: string): Promise<RepoUpdateOutcome> {
    // The user may have edited files during the fetch or while a chat reply ran.
    const inspection = await this.inspect(ctx);
    if (inspection.kind === 'stop') return inspection.outcome;
    if (inspection.kind !== 'ready') {
      return { state: 'failed', message: UPDATE_MESSAGES.moveFailed };
    }
    return this.resetKeepingChanges(ctx, inspection.branch, commit);
  }

  /**
   * Completes a move that stopped part way, for example because another
   * program had a file open. Every changed file already equals the target
   * commit, so staging those files lets `reset --keep` move the rest.
   */
  private async finishMove(ctx: RepoContext): Promise<RepoUpdateOutcome> {
    const inspection = await this.inspect(ctx);
    if (inspection.kind === 'stop') return inspection.outcome;
    if (inspection.kind === 'ready') return { state: 'updated' };
    const { status, movingTo, branch } = inspection;
    for (const paths of chunk([...status.tracked, ...status.untracked])) {
      await ctx.read(['--literal-pathspecs', 'add', '-A', '--', ...paths]);
    }
    return this.resetKeepingChanges(ctx, branch, movingTo);
  }

  private async resetKeepingChanges(
    ctx: RepoContext,
    branch: string,
    commit: string,
  ): Promise<RepoUpdateOutcome> {
    if (await this.wouldReplaceIgnoredFile(ctx, commit)) {
      return { state: 'paused', message: UPDATE_MESSAGES.localChanges };
    }

    await ctx.read(['update-ref', MOVING_REF, commit]);
    const result = await ctx.run(['reset', '--quiet', '--keep', commit]);
    if (result.exitCode === 0) {
      await this.recordServerCommit(ctx, branch, commit);
      await ctx.read(['update-ref', '-d', MOVING_REF]);
      return { state: 'updated' };
    }

    // These two git errors come from its checks, before it changes any file.
    if (/not uptodate|would be overwritten/i.test(result.stderr)) {
      await ctx.read(['update-ref', '-d', MOVING_REF]);
      return { state: 'paused', message: UPDATE_MESSAGES.localChanges };
    }
    const inUse = /unable to (unlink|create|write)/i.test(result.stderr);
    return {
      state: 'failed',
      message: inUse ? UPDATE_MESSAGES.filesInUse : UPDATE_MESSAGES.moveFailed,
      detail: plainGitDetail(result.stderr, ctx.auth.secrets),
    };
  }

  private async recordServerCommit(
    ctx: RepoContext,
    branch: string,
    commit: string,
  ): Promise<void> {
    await ctx.read(['update-ref', `refs/remotes/origin/${branch}`, commit]);
    await ctx.read(['update-ref', BASE_REF, commit]);
  }

  /**
   * Git replaces an ignored file without a warning when the new version adds
   * a file at the same path. Such a file can hold user settings, so this
   * check finds it first.
   */
  private async wouldReplaceIgnoredFile(ctx: RepoContext, commit: string): Promise<boolean> {
    const output = await ctx.read([
      'diff',
      '--cached',
      '-R',
      '--no-renames',
      '--name-status',
      '-z',
      commit,
    ]);
    const parts = output.split('\0');
    const added: string[] = [];
    const removed = new Set<string>();
    for (let i = 0; i + 1 < parts.length; i += 2) {
      if (parts[i] === 'A') added.push(parts[i + 1]);
      if (parts[i] === 'D') removed.add(foldCase(parts[i + 1]));
    }

    for (const file of added) {
      const segments = file.split('/');
      for (let depth = 1; depth <= segments.length; depth += 1) {
        const relative = segments.slice(0, depth).join('/');
        // The same update removes this tracked file, for example a change of letter case.
        if (removed.has(foldCase(relative))) break;
        const stat = await fs
          .lstat(path.join(ctx.target.localPath, relative))
          .catch(() => null);
        if (!stat) break;
        if (depth === segments.length || !stat.isDirectory()) return true;
      }
    }
    return false;
  }

  /** True when every changed file already has the contents it has in `commit`. */
  private async changesMatchCommit(
    ctx: RepoContext,
    status: RepoStatus,
    commit: string,
  ): Promise<boolean> {
    if (status.hasComplexEntry) return false;

    const different = new Set(
      (await ctx.read(['diff', '--name-only', '--no-renames', '-z', commit])).split('\0'),
    );
    if (status.tracked.some((file) => different.has(file))) return false;
    if (status.untracked.length === 0) return true;

    const blobs = new Map<string, string>();
    for (const line of (await ctx.read(['ls-tree', '-r', '-z', commit])).split('\0')) {
      const tab = line.indexOf('\t');
      if (tab > 0) blobs.set(line.slice(tab + 1), line.slice(0, tab).split(' ')[2]);
    }
    if (status.untracked.some((file) => !blobs.has(file))) return false;
    for (const paths of chunk(status.untracked)) {
      const hashes = (await ctx.read(['hash-object', '--', ...paths])).trim().split(/\r?\n/);
      if (paths.some((file, index) => blobs.get(file) !== hashes[index])) return false;
    }
    return true;
  }
}

function stop(state: 'paused' | 'failed', message: string): Inspection {
  return { kind: 'stop', outcome: { state, message } };
}

function isClean(status: RepoStatus): boolean {
  return (
    status.tracked.length === 0 && status.untracked.length === 0 && !status.hasComplexEntry
  );
}

function parseStatus(output: string): RepoStatus {
  const status: RepoStatus = {
    head: '',
    branch: null,
    upstream: null,
    tracked: [],
    untracked: [],
    hasComplexEntry: false,
  };
  for (const entry of output.split('\0')) {
    if (entry.startsWith('# branch.oid ')) {
      status.head = entry.slice('# branch.oid '.length);
    } else if (entry.startsWith('# branch.head ')) {
      const name = entry.slice('# branch.head '.length);
      status.branch = name === '(detached)' ? null : name;
    } else if (entry.startsWith('# branch.upstream ')) {
      status.upstream = entry.slice('# branch.upstream '.length);
    } else if (entry.startsWith('1 ')) {
      // `1 XY sub mH mI mW hH hI path`. The path can contain spaces.
      const stagedAndEdited = entry[2] !== '.' && entry[3] !== '.';
      if (stagedAndEdited) status.hasComplexEntry = true;
      status.tracked.push(entry.split(' ').slice(8).join(' '));
    } else if (entry.startsWith('? ')) {
      status.untracked.push(entry.slice(2));
    } else if (entry.startsWith('2 ') || entry.startsWith('u ')) {
      status.hasComplexEntry = true;
    }
  }
  return status;
}

function parseRefs(output: string): Map<string, string> {
  const refs = new Map<string, string>();
  for (const line of output.split(/\r?\n/)) {
    const space = line.lastIndexOf(' ');
    if (space > 0) refs.set(line.slice(0, space), line.slice(space + 1));
  }
  return refs;
}

function chunk(paths: string[]): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < paths.length; i += PATHS_PER_COMMAND) {
    chunks.push(paths.slice(i, i + PATHS_PER_COMMAND));
  }
  return chunks;
}

function foldCase(value: string): string {
  return process.platform === 'linux' ? value : value.toLowerCase();
}

async function pathExists(target: string): Promise<boolean> {
  return fs.access(target).then(
    () => true,
    () => false,
  );
}
