import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ApexApi } from '../main/services/apexApi';
import { writeTeamRules } from '../main/services/onboarding/teamRules';
import { parseSnapshot } from '../main/services/orgDirectory/apexOrgDirectory';

const ORIGIN = 'https://apex.example.com';
const COOKIE = 'connect.sid=s%3Asecret-session-value';

function createApi(response: Response, cookie = COOKIE) {
  const fetchMock = jest.fn(async (_url: unknown, _init?: RequestInit) => response);
  const api = new ApexApi({
    origin: ORIGIN,
    getCookieHeader: async () => cookie,
    fetch: fetchMock as unknown as typeof fetch,
  });
  return { api, fetchMock };
}

describe('ApexApi', () => {
  it('sends the session cookie and a JSON body', async () => {
    const { api, fetchMock } = createApi(Response.json({ ok: true }));
    await api.requestTeams('POST', '/join', { teamIds: ['a'] });
    expect(fetchMock).toHaveBeenCalledWith(
      `${ORIGIN}/api/platform-admin/desktop-teams/join`,
      expect.objectContaining({
        method: 'POST',
        body: '{"teamIds":["a"]}',
        headers: { Cookie: COOKIE, 'Content-Type': 'application/json' },
      }),
    );
  });

  it('gives plain errors for a missing session and a server message', async () => {
    const signedOut = createApi(Response.json({}), '');
    await expect(signedOut.api.requestTeams('GET', '/mine')).rejects.toThrow('Sign in to Apex');
    expect(signedOut.fetchMock).not.toHaveBeenCalled();

    const ended = createApi(new Response(null, { status: 401 }));
    await expect(ended.api.requestTeams('GET', '/mine')).rejects.toThrow('sign-in ended');

    const refused = createApi(Response.json({ error: 'Select at least one team.' }, { status: 400 }));
    await expect(refused.api.requestTeams('POST', '/join')).rejects.toThrow('Select at least one');
  });

  it('reuses a chat token only while the user has a team', async () => {
    const expiresAt = new Date(Date.now() + 60 * 60_000).toISOString();
    let status = 'approved';
    const fetchMock = jest.fn(async (url: unknown) => {
      if (String(url).endsWith('/mine')) {
        return Response.json({ isSuperAdmin: false, teams: [{ status }] });
      }
      return status === 'approved'
        ? Response.json({ credential: { token: 'short-token', expiresAt } })
        : Response.json({ error: 'Join a team to use the chat.' }, { status: 403 });
    });
    const api = new ApexApi({
      origin: ORIGIN,
      getCookieHeader: async () => COOKIE,
      fetch: fetchMock as unknown as typeof fetch,
    });
    const tokenRequests = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/chat-token')).length;

    await expect(api.getChatToken()).resolves.toBe('short-token');
    await expect(api.getChatToken()).resolves.toBe('short-token');
    expect(tokenRequests()).toBe(1);

    status = 'none';
    await expect(api.getChatToken()).rejects.toThrow('Join a team');

    const noKey = createApi(Response.json({ credential: null }));
    await expect(noKey.api.getChatToken()).resolves.toBeNull();
  });

  it('sends Azure DevOps downloads to Apex and scopes the session to that address', async () => {
    const { api } = createApi(Response.json({}));
    const { env, secrets } = await api.getGitAuth();
    const gitUrl = `${ORIGIN}/api/platform-admin/desktop-teams/git/`;
    expect(env).toMatchObject({
      GIT_CONFIG_COUNT: '4',
      GIT_CONFIG_KEY_3: 'credential.helper',
      GIT_CONFIG_VALUE_3: '',
      GIT_CONFIG_KEY_0: `url.${gitUrl}.insteadOf`,
      GIT_CONFIG_VALUE_0: 'https://dev.azure.com/',
      GIT_CONFIG_KEY_1: `http.${gitUrl}.extraHeader`,
      GIT_CONFIG_VALUE_1: `Cookie: ${COOKIE}`,
    });
    expect(secrets).toContain('s%3Asecret-session-value');
  });
});

describe('parseSnapshot', () => {
  it('rejects an answer with no user', () => {
    expect(() => parseSnapshot({ teams: [] })).toThrow('cannot read');
  });

  it('treats an unknown status as not joined', () => {
    const snapshot = parseSnapshot({
      user: { id: 'u', displayName: 'Sam', email: '' },
      isSuperAdmin: 'yes',
      teams: [{ id: 't', name: 'Team', description: 'For support.', status: 'owner' }],
    });
    expect(snapshot.isPlatformAdmin).toBe(false);
    expect(snapshot.teams[0]).toMatchObject({
      description: 'For support.',
      status: 'none',
      repos: [],
      rules: '',
    });
  });
});

describe('writeTeamRules', () => {
  it('writes, keeps, and removes team rule files only', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-rules-'));
    try {
      const rulesDir = path.join(dir, '.cursor', 'rules');
      const team = { id: 'team-1', name: 'Platform "A"', rules: 'Use plain words.' };
      expect(await writeTeamRules(dir, [team])).toBe(true);
      expect(await writeTeamRules(dir, [team])).toBe(false);
      const content = await fs.readFile(path.join(rulesDir, 'apex-team-team-1.mdc'), 'utf8');
      expect(content).toContain('alwaysApply: true');
      expect(content).toContain('Use plain words.');

      await fs.writeFile(path.join(rulesDir, 'mine.mdc'), 'user file');
      expect(await writeTeamRules(dir, [])).toBe(true);
      expect(await fs.readdir(rulesDir)).toEqual(['mine.mdc']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
