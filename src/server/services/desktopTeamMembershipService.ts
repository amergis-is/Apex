import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { appUsers, desktopTeamBundles, desktopTeamMemberships } from '../db/schema';
import type {
  DesktopTeamMember,
  DesktopTeamMine,
  DesktopTeamRepository,
} from '../../shared/types/desktopTeams';
import { isSuperAdminEmail } from '../utils/superAdmin';
import { DesktopTeamBundleError } from './desktopTeamBundleService';
import { createNotification } from './notificationService';

type BundleRow = typeof desktopTeamBundles.$inferSelect;

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const MAX_TEAMS_PER_REQUEST = 50;

export interface RepositoryAddress {
  org: string;
  project: string;
  repository: string;
}

/** A repository entry is `Repo`, or `Project/Repo` for another ADO project. */
export function toRepositoryAddress(
  bundle: { adoOrg: string; adoProject: string },
  entry: string,
): RepositoryAddress {
  const slash = entry.indexOf('/');
  return {
    org: bundle.adoOrg,
    project: slash > 0 ? entry.slice(0, slash).trim() : bundle.adoProject,
    repository: slash > 0 ? entry.slice(slash + 1).trim() : entry,
  };
}

export function toDesktopTeamRepository(address: RepositoryAddress): DesktopTeamRepository {
  const { org, project, repository } = address;
  return {
    id: `${org}/${project}/${repository}`.toLowerCase(),
    name: repository,
    projectName: project,
    remoteUrl: `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_git/${encodeURIComponent(repository)}`,
  };
}

function bundleRepositories(bundle: BundleRow): DesktopTeamRepository[] {
  const entries = Array.isArray(bundle.repositories) ? bundle.repositories : [];
  return entries.map((entry) => toDesktopTeamRepository(toRepositoryAddress(bundle, entry)));
}

function requireUuid(id: string): string {
  if (!UUID_PATTERN.test(id)) {
    throw new DesktopTeamBundleError('INVALID', 'The id is not valid.');
  }
  return id;
}

/** Enabled teams with the user's join status. Repositories and rules need approval. */
export async function listTeamsForUser(userId: string): Promise<DesktopTeamMine[]> {
  const rows = await db
    .select({ bundle: desktopTeamBundles, status: desktopTeamMemberships.status })
    .from(desktopTeamBundles)
    .leftJoin(
      desktopTeamMemberships,
      and(
        eq(desktopTeamMemberships.teamId, desktopTeamBundles.id),
        eq(desktopTeamMemberships.userId, userId),
      ),
    )
    .where(eq(desktopTeamBundles.enabled, true))
    .orderBy(asc(desktopTeamBundles.displayName));

  return rows.map(({ bundle, status }) => {
    const repositories = bundleRepositories(bundle);
    const approved = status === 'approved';
    return {
      id: bundle.id,
      name: bundle.displayName,
      description: bundle.description,
      status: status ?? 'none',
      repositoryNames: repositories.map((repo) => repo.name),
      repositories: approved ? repositories : [],
      rules: approved ? bundle.rules : '',
    };
  });
}

/**
 * Asks to join one or more teams. A request that is pending or approved stays
 * as it is, and a rejected request opens again. Super Admins join at once.
 */
export async function requestToJoinTeams(input: {
  userId: string;
  userLabel: string;
  isSuperAdmin: boolean;
  teamIds: unknown;
}): Promise<void> {
  const { userId, userLabel, isSuperAdmin } = input;
  if (
    !Array.isArray(input.teamIds) ||
    input.teamIds.length === 0 ||
    input.teamIds.length > MAX_TEAMS_PER_REQUEST ||
    !input.teamIds.every((id): id is string => typeof id === 'string' && UUID_PATTERN.test(id))
  ) {
    throw new DesktopTeamBundleError('INVALID', 'Select at least one team.');
  }
  const teamIds = [...new Set(input.teamIds.map((id) => id.toLowerCase()))];

  const teams = await db
    .select({ id: desktopTeamBundles.id, name: desktopTeamBundles.displayName })
    .from(desktopTeamBundles)
    .where(and(inArray(desktopTeamBundles.id, teamIds), eq(desktopTeamBundles.enabled, true)));
  if (teams.length !== teamIds.length) {
    throw new DesktopTeamBundleError('NOT_FOUND', 'A selected team is no longer available.');
  }

  const now = new Date().toISOString();
  const values = {
    status: isSuperAdmin ? ('approved' as const) : ('pending' as const),
    requestedAt: now,
    reviewedBy: isSuperAdmin ? userId : null,
    reviewedAt: isSuperAdmin ? now : null,
  };
  const changed = await db
    .insert(desktopTeamMemberships)
    .values(teams.map((team) => ({ teamId: team.id, userId, ...values })))
    .onConflictDoUpdate({
      target: [desktopTeamMemberships.teamId, desktopTeamMemberships.userId],
      set: values,
      setWhere: isSuperAdmin
        ? ne(desktopTeamMemberships.status, 'approved')
        : eq(desktopTeamMemberships.status, 'rejected'),
    })
    .returning({ teamId: desktopTeamMemberships.teamId });

  if (isSuperAdmin || changed.length === 0) return;
  const changedIds = new Set(changed.map((row) => row.teamId));
  const names = teams.filter((team) => changedIds.has(team.id)).map((team) => team.name);
  await notifySuperAdmins(userId, `${userLabel} asked to join ${names.join(', ')}.`);
}

/** Removes the user's own request while nobody has approved it. */
export async function cancelJoinRequest(userId: string, teamId: string): Promise<void> {
  await db
    .delete(desktopTeamMemberships)
    .where(
      and(
        eq(desktopTeamMemberships.teamId, requireUuid(teamId)),
        eq(desktopTeamMemberships.userId, userId),
        eq(desktopTeamMemberships.status, 'pending'),
      ),
    );
}

/** Pending requests and approved members, for the Desktop Teams admin screen. */
export async function listDesktopTeamMembers(): Promise<DesktopTeamMember[]> {
  const rows = await db
    .select({
      id: desktopTeamMemberships.id,
      teamId: desktopTeamMemberships.teamId,
      teamName: desktopTeamBundles.displayName,
      userId: desktopTeamMemberships.userId,
      displayName: appUsers.displayName,
      email: appUsers.email,
      status: desktopTeamMemberships.status,
      requestedAt: desktopTeamMemberships.requestedAt,
    })
    .from(desktopTeamMemberships)
    .innerJoin(desktopTeamBundles, eq(desktopTeamMemberships.teamId, desktopTeamBundles.id))
    .innerJoin(appUsers, eq(desktopTeamMemberships.userId, appUsers.oid))
    .where(ne(desktopTeamMemberships.status, 'rejected'))
    .orderBy(asc(desktopTeamMemberships.requestedAt));

  return rows.map((row) => ({
    ...row,
    displayName: row.displayName ?? row.userId,
    email: row.email ?? '',
  }));
}

export async function reviewJoinRequest(
  membershipId: string,
  decision: 'approved' | 'rejected',
  reviewedBy: string | null,
): Promise<void> {
  const [row] = await db
    .update(desktopTeamMemberships)
    .set({ status: decision, reviewedBy, reviewedAt: new Date().toISOString() })
    .where(
      and(
        eq(desktopTeamMemberships.id, requireUuid(membershipId)),
        eq(desktopTeamMemberships.status, 'pending'),
      ),
    )
    .returning({
      userId: desktopTeamMemberships.userId,
      teamId: desktopTeamMemberships.teamId,
    });
  if (!row) {
    throw new DesktopTeamBundleError('NOT_FOUND', 'No pending join request found.');
  }

  try {
    const [team] = await db
      .select({ name: desktopTeamBundles.displayName })
      .from(desktopTeamBundles)
      .where(eq(desktopTeamBundles.id, row.teamId));
    const name = team?.name ?? 'the team';
    await createNotification(row.userId, {
      type: 'user-action',
      title: decision === 'approved' ? 'Team request approved' : 'Team request declined',
      body:
        decision === 'approved'
          ? `You are now in ${name}. Apex Desktop sets up your workspace.`
          : `Your request to join ${name} was declined.`,
    });
  } catch (err) {
    console.error('[desktopTeams] Failed to notify the requester:', (err as Error).message);
  }
}

/** Ends a membership. Files that are already on the user's computer stay there. */
export async function removeDesktopTeamMember(membershipId: string): Promise<void> {
  const [row] = await db
    .delete(desktopTeamMemberships)
    .where(eq(desktopTeamMemberships.id, requireUuid(membershipId)))
    .returning({ id: desktopTeamMemberships.id });
  if (!row) {
    throw new DesktopTeamBundleError('NOT_FOUND', 'Team member not found.');
  }
}

/**
 * Returns the repository when one of the user's approved, enabled teams lists
 * it. Returns null otherwise. The names come from the team, not from the caller.
 */
export async function findApprovedRepository(
  userId: string,
  requested: RepositoryAddress,
): Promise<RepositoryAddress | null> {
  const wantedId = toDesktopTeamRepository(requested).id;
  const bundles = await db
    .select({
      adoOrg: desktopTeamBundles.adoOrg,
      adoProject: desktopTeamBundles.adoProject,
      repositories: desktopTeamBundles.repositories,
    })
    .from(desktopTeamMemberships)
    .innerJoin(desktopTeamBundles, eq(desktopTeamMemberships.teamId, desktopTeamBundles.id))
    .where(
      and(
        eq(desktopTeamMemberships.userId, userId),
        eq(desktopTeamMemberships.status, 'approved'),
        eq(desktopTeamBundles.enabled, true),
      ),
    );
  for (const bundle of bundles) {
    for (const entry of bundle.repositories ?? []) {
      const address = toRepositoryAddress(bundle, entry);
      if (toDesktopTeamRepository(address).id === wantedId) return address;
    }
  }
  return null;
}

async function notifySuperAdmins(requesterId: string, body: string): Promise<void> {
  try {
    const users = await db.select({ oid: appUsers.oid, email: appUsers.email }).from(appUsers);
    const admins = users.filter(
      (user) => user.email && isSuperAdminEmail(user.email) && user.oid !== requesterId,
    );
    await Promise.allSettled(
      admins.map((admin) =>
        createNotification(admin.oid, {
          type: 'user-action',
          title: 'New desktop team request',
          body,
          link: '/platform-admin',
        }),
      ),
    );
  } catch (err) {
    console.error('[desktopTeams] Failed to notify super admins:', (err as Error).message);
  }
}
