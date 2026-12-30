const TOKEN_URL = 'https://api.cursor.com/v1/sub-tokens';
const REQUEST_TIMEOUT_MS = 15_000;
const NOT_STARTED =
  'Apex could not start your chat. Ask an Apex admin to check that you are in the Cursor team.';

export class ChatTokenError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ChatTokenError';
  }
}

export interface DesktopChatToken {
  token: string;
  expiresAt: string;
}

/**
 * Uses the server's service account key to create a one-hour Cursor token for one
 * team member. The key never leaves the server. Returns null when the server has
 * no key.
 */
export async function createDesktopChatToken(
  email: string | null | undefined,
): Promise<DesktopChatToken | null> {
  const key = process.env.CURSOR_API_KEY?.trim();
  if (!key) return null;
  if (!email) {
    throw new ChatTokenError(403, 'Your account has no email address, so the chat cannot start.');
  }

  let response: Response;
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ forUserEmail: email }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new ChatTokenError(502, 'Cursor is not available. Try again in a minute.');
  }

  const body = (await response.json().catch(() => null)) as {
    accessToken?: unknown;
    expiresAt?: unknown;
  } | null;
  if (!response.ok) {
    console.error(
      `[desktopTeams] Cursor refused a chat token: ${response.status} ${JSON.stringify(body)?.slice(0, 300)}`,
    );
    throw new ChatTokenError(502, NOT_STARTED);
  }
  if (typeof body?.accessToken !== 'string' || typeof body.expiresAt !== 'string') {
    throw new ChatTokenError(502, NOT_STARTED);
  }
  return { token: body.accessToken, expiresAt: body.expiresAt };
}
