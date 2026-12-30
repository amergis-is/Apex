import { ChatTokenError, createDesktopChatToken } from '../services/desktopChatTokenService';

describe('createDesktopChatToken', () => {
  const savedKey = process.env.CURSOR_API_KEY;
  const savedFetch = global.fetch;

  afterEach(() => {
    if (savedKey === undefined) delete process.env.CURSOR_API_KEY;
    else process.env.CURSOR_API_KEY = savedKey;
    global.fetch = savedFetch;
    jest.restoreAllMocks();
  });

  it('returns null when the server has no key', async () => {
    delete process.env.CURSOR_API_KEY;
    await expect(createDesktopChatToken('sam@example.com')).resolves.toBeNull();
  });

  it('asks for a token for the signed-in user', async () => {
    process.env.CURSOR_API_KEY = 'server-key';
    const fetchMock = jest.fn(async (_url: unknown, _init?: RequestInit) =>
      Response.json({ accessToken: 'short-token', expiresAt: '2026-12-30T16:00:00.000Z' }),
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(createDesktopChatToken('sam@example.com')).resolves.toEqual({
      token: 'short-token',
      expiresAt: '2026-12-30T16:00:00.000Z',
    });
    expect(fetchMock.mock.calls[0][1]?.body).toBe('{"forUserEmail":"sam@example.com"}');
  });

  it('gives a plain error when Cursor refuses', async () => {
    process.env.CURSOR_API_KEY = 'server-key';
    jest.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = jest.fn(async () =>
      Response.json({ error: 'no such member' }, { status: 404 }),
    ) as unknown as typeof fetch;

    await expect(createDesktopChatToken('sam@example.com')).rejects.toThrow(ChatTokenError);
  });
});
