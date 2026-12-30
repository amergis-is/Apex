import type { GitAuth, RepoCloneAuthProvider } from './onboarding/repoCloner';

const TEAMS_PATH = '/api/platform-admin/desktop-teams';
const ADO_URL = 'https://dev.azure.com/';
const REQUEST_TIMEOUT_MS = 20_000;
/** A token with less time left is replaced, so it does not end in the middle of a reply. */
const RENEW_BEFORE_MS = 15 * 60_000;

export interface ApexApiDeps {
  /** Apex web origin, for example `https://apex.amergis.com`. */
  origin: string;
  /** Reads the web session cookies. Returns an empty string when signed out. */
  getCookieHeader: () => Promise<string>;
  fetch?: typeof fetch;
}

/** Calls the Apex server as the signed-in web user. Never logs the cookies. */
export class ApexApi implements RepoCloneAuthProvider {
  private chatToken: { cookie: string; token: string; renewAt: number } | null = null;

  constructor(private readonly deps: ApexApiDeps) {}

  async requestTeams(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<unknown> {
    const cookie = await this.deps.getCookieHeader();
    if (!cookie) throw new Error('Sign in to Apex first.');
    const run = this.deps.fetch ?? fetch;
    let response: Response;
    try {
      response = await run(`${this.deps.origin}${TEAMS_PATH}${path}`, {
        method,
        headers: {
          Cookie: cookie,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new Error('Apex is not available. Check your connection and try again.');
    }
    if (response.status === 401) throw new Error('Your sign-in ended. Sign in to Apex again.');
    if (!response.ok) {
      const error = ((await response.json().catch(() => null)) as { error?: unknown } | null)?.error;
      throw new Error(typeof error === 'string' ? error : 'Apex could not load your teams.');
    }
    return response.json();
  }

  /**
   * A one-hour Cursor token for the signed-in user, kept in memory only. Null
   * means the server has no Cursor key, so this computer's own access applies.
   */
  async getChatToken(): Promise<string | null> {
    const cookie = await this.deps.getCookieHeader();
    const saved = this.chatToken;
    // Cursor cannot cancel a token, so a saved one is used only while the user has a team.
    if (saved && saved.cookie === cookie && Date.now() < saved.renewAt && (await this.hasTeam())) {
      return saved.token;
    }
    this.chatToken = null;
    const { credential } = (await this.requestTeams('POST', '/chat-token')) as {
      credential: { token: string; expiresAt: string } | null;
    };
    if (!credential) return null;
    const renewAt = Date.parse(credential.expiresAt) - RENEW_BEFORE_MS;
    this.chatToken = { cookie, token: credential.token, renewAt };
    return credential.token;
  }

  /** The same rule the server uses to give out a token. */
  private async hasTeam(): Promise<boolean> {
    const mine = (await this.requestTeams('GET', '/mine')) as {
      isSuperAdmin?: boolean;
      teams?: Array<{ status?: string }>;
    };
    return mine.isSuperAdmin === true || !!mine.teams?.some((team) => team.status === 'approved');
  }

  /**
   * Sends git downloads through Apex. Each folder keeps its Azure DevOps
   * address, and git swaps that address only for this one command. The session
   * goes through the environment, so it never shows on a command line.
   */
  async getGitAuth(): Promise<GitAuth> {
    const cookie = await this.deps.getCookieHeader();
    if (!cookie) throw new Error('Sign in to Apex first.');
    const gitUrl = `${this.deps.origin}${TEAMS_PATH}/git/`;
    const config: Array<[string, string]> = [
      [`url.${gitUrl}.insteadOf`, ADO_URL],
      [`http.${gitUrl}.extraHeader`, `Cookie: ${cookie}`],
      [`http.${gitUrl}.followRedirects`, 'false'],
      // The bundled git has a credential manager. With an ended session it would
      // open its own sign-in window and wait. An empty value turns it off.
      ['credential.helper', ''],
    ];
    const env: Record<string, string> = { GIT_CONFIG_COUNT: String(config.length) };
    config.forEach(([key, value], index) => {
      env[`GIT_CONFIG_KEY_${index}`] = key;
      env[`GIT_CONFIG_VALUE_${index}`] = value;
    });
    const values = cookie.split('; ').map((pair) => pair.slice(pair.indexOf('=') + 1));
    return { env, secrets: [cookie, ...values.filter((value) => value.length >= 8)] };
  }
}
