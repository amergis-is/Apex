import { execFile, type ChildProcess } from 'node:child_process';
import { sanitizeGitText, type RepoCloneAuthProvider } from './repoCloner';

export interface GitRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/**
 * Runs one git command with the bundled git binary.
 * Tests replace this function. Production uses dugite `spawn`, which streams
 * stderr so the UI can show real clone progress and cancel can kill the child.
 */
export type GitSpawnRunner = (
  args: string[],
  cwd: string,
  env: Record<string, string | undefined>,
  signal: AbortSignal,
  onStderrChunk: (chunk: string) => void,
) => Promise<GitRunResult>;

/**
 * Stops git and the processes it started. On Windows `git.exe` is a small
 * launcher, so `child.kill()` ends the launcher but leaves the real git and
 * its network helper running.
 */
function killGitProcessTree(child: ChildProcess): void {
  if (process.platform !== 'win32' || !child.pid) {
    child.kill();
    return;
  }
  execFile(
    'taskkill',
    ['/PID', String(child.pid), '/T', '/F'],
    { windowsHide: true },
    (error) => {
      if (error) child.kill();
    },
  );
}

export async function defaultGitSpawnRunner(
  args: string[],
  cwd: string,
  env: Record<string, string | undefined>,
  signal: AbortSignal,
  onStderrChunk: (chunk: string) => void,
): Promise<GitRunResult> {
  // Loaded on first use only. Startup stays fast and demo mode never loads it.
  const dugite = await import('dugite');
  return new Promise<GitRunResult>((resolve, reject) => {
    const child = dugite.spawn(args, cwd, { env });
    let stdout = '';
    let stderr = '';

    const onAbort = (): void => {
      killGitProcessTree(child);
    };
    if (signal.aborted) {
      killGitProcessTree(child);
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      onStderrChunk(chunk);
    });
    child.on('error', (error) => {
      signal.removeEventListener('abort', onAbort);
      reject(error);
    });
    child.on('close', (code) => {
      signal.removeEventListener('abort', onAbort);
      resolve({ exitCode: code ?? -1, stdout, stderr });
    });
  });
}

export interface GitAuth {
  /** `-c` arguments that go before the git subcommand. */
  args: string[];
  /** Values that must be removed from any text that leaves the git layer. */
  secrets: string[];
}

export async function readGitAuth(authProvider?: RepoCloneAuthProvider): Promise<GitAuth> {
  const authHeader = authProvider ? await authProvider.getAuthHeader() : null;
  if (!authHeader) return { args: [], secrets: [] };
  const headerValue = authHeader.startsWith('Authorization:')
    ? authHeader
    : `Authorization: ${authHeader}`;
  return {
    args: ['-c', `http.extraHeader=${headerValue}`],
    secrets: [authHeader, `Authorization: ${authHeader}`, authHeader.replace(/^Basic\s+/i, '')],
  };
}

export function plainGitDetail(text: string, secrets: string[]): string {
  const cleaned = sanitizeGitText(text, secrets).replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Check your connection and try again.';
  return cleaned.length > 240 ? `${cleaned.slice(0, 237)}...` : cleaned;
}
