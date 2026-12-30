import fs from 'node:fs/promises';
import path from 'node:path';
import type { OrgRepo, RepoCloneStatus } from '../../../shared/onboarding';

/** Marker file written by the demo cloner so a later launch can spot its folders. */
export const DEMO_CLONE_MARKER = '.apex-demo.json';

export interface RepoCloneRequest {
  repo: OrgRepo;
  /** Full target folder. The service builds it as `<parent>/<project>/<repo>`. */
  targetDir: string;
  /** Abort signal from the onboarding service. Cloners must stop fast on abort. */
  signal: AbortSignal;
}

export interface RepoCloneResult {
  localPath: string;
  status: RepoCloneStatus;
}

/** `detail` is a plain sentence about the current work, for the user. */
export type RepoCloneProgress = (percent: number, detail?: string) => void;

/**
 * One clone engine behind one interface.
 * Production uses the bundled-git cloner (dugite). Demo mode uses the demo cloner.
 * A second engine can be added later without UI or service changes.
 */
export interface RepoCloner {
  cloneRepo(
    request: RepoCloneRequest,
    onProgress: RepoCloneProgress,
  ): Promise<RepoCloneResult>;
}

export interface GitAuth {
  /** Extra environment for one git command that talks to the server. */
  env: Record<string, string>;
  /** Values that must be removed from any text that leaves the git layer. */
  secrets: string[];
}

/** Gives git commands their sign-in. Must never log the returned values. */
export interface RepoCloneAuthProvider {
  getGitAuth(): Promise<GitAuth>;
}

/** Turns a project or repo name into one safe folder name. */
export function toSafeFolderName(name: string): string {
  const cleaned = name
    .replace(/[<>:"|?*\\/]+/g, '-')
    .replace(/[. ]+$/g, '')
    .trim();
  return cleaned || 'folder';
}

export type TargetDirState = 'missing' | 'empty' | 'git' | 'demo' | 'other';

/** Classifies a clone target folder without reading file contents. */
export async function checkTargetDir(targetDir: string): Promise<TargetDirState> {
  let entries: string[];
  try {
    entries = await fs.readdir(targetDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 'missing';
    throw error;
  }
  if (entries.includes('.git')) return 'git';
  if (entries.includes(DEMO_CLONE_MARKER)) return 'demo';
  return entries.length === 0 ? 'empty' : 'other';
}

export function isPathInside(parentDir: string, candidate: string): boolean {
  const parent = path.resolve(parentDir);
  const child = path.resolve(candidate);
  return child === parent || child.startsWith(parent + path.sep);
}

/** Git counts each phase from 0 to 100. These are their parts of the one bar. */
const CLONE_PHASES: Record<string, { from: number; to: number; label: string }> = {
  'Receiving objects': { from: 0, to: 85, label: 'Downloading' },
  'Resolving deltas': { from: 85, to: 90, label: 'Checking the files' },
  'Updating files': { from: 90, to: 99, label: 'Saving files' },
};

/**
 * Reads the newest git progress line, for example
 * `Receiving objects: 42% (42/100), 12.50 MiB | 3.10 MiB/s`.
 */
export function parseCloneProgress(chunk: string): { percent: number; detail: string } | null {
  const lines = [
    ...chunk.matchAll(
      /(Receiving objects|Resolving deltas|Updating files):\s+(\d{1,3})% \((\d+)\/(\d+)\)(?:, ([\d.]+ \w+) \| ([\d.]+ \w+\/s))?/g,
    ),
  ];
  const last = lines[lines.length - 1];
  if (!last) return null;
  const [, name, phasePercent, done, total, size, speed] = last;
  const { from, to, label } = CLONE_PHASES[name];
  const percent = Math.floor(from + ((to - from) * Math.min(100, Number(phasePercent))) / 100);
  const amount = size
    ? `${size} so far, ${speed}`.replace(/([KMG])iB/g, '$1B')
    : `${Number(done).toLocaleString('en-US')} of ${Number(total).toLocaleString('en-US')}`;
  return { percent, detail: `${label}: ${amount}` };
}

/** Removes secrets and URL credentials from git output before it reaches the UI or logs. */
export function sanitizeGitText(text: string, secrets: string[]): string {
  let cleaned = text;
  for (const secret of secrets) {
    if (secret) cleaned = cleaned.split(secret).join('[hidden]');
  }
  cleaned = cleaned.replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1[hidden]@');
  cleaned = cleaned.replace(/Authorization:\s*[^\s"']+/gi, 'Authorization: [hidden]');
  return cleaned;
}

/** Normalizes a clone URL for an equality check. */
export function normalizeRemoteUrl(url: string): string {
  return url
    .trim()
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/i, '$1')
    .replace(/\/+$/g, '')
    .replace(/\.git$/i, '')
    .toLowerCase();
}

export function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  const error = new Error('Clone cancelled');
  error.name = 'AbortError';
  throw error;
}
