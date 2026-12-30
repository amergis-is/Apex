import { Router, type Request, type Response } from 'express';
import type {
  DesktopChatTokenResponse,
  DesktopTeamsMineResponse,
} from '../../shared/types/desktopTeams';
import { ChatTokenError, createDesktopChatToken } from '../services/desktopChatTokenService';
import { DesktopTeamBundleError } from '../services/desktopTeamBundleService';
import { forwardGitDownload, GitDownloadError } from '../services/desktopGitDownloadService';
import {
  cancelJoinRequest,
  findApprovedRepository,
  listTeamsForUser,
  requestToJoinTeams,
} from '../services/desktopTeamMembershipService';
import { getDisplayName, getUserEmail, getUserId } from '../utils/requestUser';
import { isSuperAdminRequest } from '../utils/superAdmin';

/**
 * Desktop team routes for any signed-in user. platformAdmin.ts mounts this
 * router above its Super Admin check. The mount in index.ts already requires
 * an authenticated session.
 */
const router = Router();

function sendError(res: Response, err: unknown): void {
  if (res.headersSent) {
    const { message, cause } = err as Error & { cause?: Error };
    console.error('[desktopTeams] Download stopped early:', message, cause?.message ?? '');
    res.destroy();
    return;
  }
  if (err instanceof DesktopTeamBundleError) {
    res.status(err.kind === 'NOT_FOUND' ? 404 : 400).json({ error: err.message });
    return;
  }
  if (err instanceof GitDownloadError) {
    res.status(err.status).type('text/plain').send(err.message);
    return;
  }
  if (err instanceof ChatTokenError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error('[desktopTeams] Request failed:', (err as Error).message);
  res.status(500).json({ error: 'Internal server error' });
}

async function sendMine(req: Request, res: Response): Promise<void> {
  const userId = getUserId(req);
  const body: DesktopTeamsMineResponse = {
    user: {
      id: userId,
      displayName: getDisplayName(req),
      email: getUserEmail(req) ?? '',
    },
    isSuperAdmin: isSuperAdminRequest(req),
    teams: await listTeamsForUser(userId),
  };
  res.json(body);
}

router.get('/mine', async (req: Request, res: Response): Promise<void> => {
  try {
    await sendMine(req, res);
  } catch (err) {
    sendError(res, err);
  }
});

router.post('/join', async (req: Request, res: Response): Promise<void> => {
  try {
    await requestToJoinTeams({
      userId: getUserId(req),
      userLabel: getDisplayName(req),
      isSuperAdmin: isSuperAdminRequest(req),
      teamIds: (req.body as { teamIds?: unknown } | undefined)?.teamIds,
    });
    await sendMine(req, res);
  } catch (err) {
    sendError(res, err);
  }
});

router.delete('/join/:teamId', async (req: Request, res: Response): Promise<void> => {
  try {
    await cancelJoinRequest(getUserId(req), req.params.teamId);
    await sendMine(req, res);
  } catch (err) {
    sendError(res, err);
  }
});

// A short-lived Cursor token for the local chat. Approved members and Super Admins only.
router.post('/chat-token', async (req: Request, res: Response): Promise<void> => {
  try {
    const approved =
      isSuperAdminRequest(req) ||
      (await listTeamsForUser(getUserId(req))).some((team) => team.status === 'approved');
    if (!approved) throw new ChatTokenError(403, 'Join a team to use the chat.');
    const credential = await createDesktopChatToken(getUserEmail(req));
    res.setHeader('Cache-Control', 'no-store');
    const body: DesktopChatTokenResponse = { credential };
    res.json(body);
  } catch (err) {
    sendError(res, err);
  }
});

// ── Read-only git download ────────────────────────────────────────────────────
// Only `git-upload-pack` (clone and fetch) has a route, so nobody can push here.

async function handleGit(
  req: Request,
  res: Response,
  operation: 'info/refs' | 'git-upload-pack',
): Promise<void> {
  try {
    const { org, project, repository } = req.params;
    const approved = await findApprovedRepository(getUserId(req), { org, project, repository });
    if (!approved) {
      throw new GitDownloadError(403, 'You do not have access to these project files.');
    }
    await forwardGitDownload(req, res, approved, operation);
  } catch (err) {
    sendError(res, err);
  }
}

router.get(
  '/git/:org/:project/_git/:repository/info/refs',
  async (req: Request, res: Response): Promise<void> => {
    if (req.query.service !== 'git-upload-pack') {
      res.status(403).type('text/plain').send('Apex only supports downloads.');
      return;
    }
    await handleGit(req, res, 'info/refs');
  },
);

router.post(
  '/git/:org/:project/_git/:repository/git-upload-pack',
  (req: Request, res: Response): Promise<void> => handleGit(req, res, 'git-upload-pack'),
);

export default router;
