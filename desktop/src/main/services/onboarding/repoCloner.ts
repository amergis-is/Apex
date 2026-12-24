import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  OrgProject,
  OrgRepo,
  RepoCloneStatus,
} from '../../../shared/onboarding';

/** Marker file written by the demo cloner so a later launch can spot its folders. */
export const DEMO_CLONE_MARKER = '.apex-demo.json';

export interface RepoCloneRequest {
  repo: OrgRepo;
  project: OrgProject;
  /** Full target folder. The service builds it as `<parent>/<project>/<repo>`. */
  targetDir: string;
  /** Abort signal from the onboarding service. Cloners must stop fast on abort. */
  signal: AbortSignal;
}

export interface RepoCloneResult {
  localPath: string;
  status: RepoCloneStatus;
}

export type RepoCloneProgress = (percent: number) => void;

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

/** Gives the git clone step a sign-in header. Must never log the returned value. */
export interface RepoCloneAuthProvider {
  getAuthHeader(): Promise<string | null>;
}

/**
 * Reads a personal access token from the environment.
 * Phase 1 token source for Azure DevOps clones. Entra SSO will replace this class.
 */
export class EnvPatAuthProvider implements RepoCloneAuthProvider {
  constructor(private readonly env: NodeJS.ProcessEnv) {}

  async getAuthHeader(): Promise<string | null> {
    const pat = this.env.APEX_DESKTOP_ADO_PAT?.trim();
    if (!pat) return null;
    const basic = Buffer.from(`:${pat}`, 'utf8').toString('base64');
    return `Basic ${basic}`;
  }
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

/** Reads the percent value from one git progress chunk, for example `Receiving objects: 42%`. */
export function parseClonePercent(chunk: string): number | null {
  const matches = chunk.match(/(\d{1,3})%/g);
  if (!matches || matches.length === 0) return null;
  const last = Number.parseInt(matches[matches.length - 1], 10);
  if (!Number.isFinite(last)) return null;
  return Math.max(0, Math.min(100, last));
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
