import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { appUsers, projectAccessRequests, userProjectAssignments } from '../db/schema';
import { getAssignmentsForUser } from './userProjectAssignmentService';
import { listProjectCatalog } from './projectCatalogService';
import { createNotification } from './notificationService';
import { isSuperAdminEmail } from '../utils/superAdmin';
import {
  isValidAccessRequestReason,
  normalizeAccessRequestReason,
} from '../../shared/accessRequestReason';
import type {
  PlatformAdminAccessRequest,
  PlatformAdminProject,
  ProjectAccessRequest,
  ProjectAccessRequestStatus,
} from '../../shared/types/platformAdmin';

const MAX_NOTIFICATION_PREVIEW_LENGTH = 120;

export class AccessRequestValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AccessRequestValidationError';
  }
}

type RequestRow = {
  id: string;
  userId: string;
  project: string | null;
  status: ProjectAccessRequestStatus;
  requestedAt: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
};

type AdminRequestRow = RequestRow & {
  requestReason: string | null;
  displayName: string | null;
  email: string | null;
};

function normalizeProjects(projects: string[]): string[] {
  const byLowerName = new Map<string, string>();

  projects.forEach((project) => {
    const normalized = project.trim();
    if (!normalized) return;
    const key = normalized.toLowerCase();
    if (!byLowerName.has(key)) byLowerName.set(key, normalized);
  });

  return [...byLowerName.values()];
}

function toRequest(row: RequestRow): ProjectAccessRequest {
  return {
    id: row.id,
    userId: row.userId,
    project: row.project,
    status: row.status,
    requestedAt: row.requestedAt,
    reviewedBy: row.reviewedBy,
    reviewedAt: row.reviewedAt,
    reviewNote: row.reviewNote,
  };
}

function toAdminRequest(row: AdminRequestRow): PlatformAdminAccessRequest {
  return {
    ...toRequest(row),
    displayName: row.displayName ?? row.userId,
    email: row.email ?? '',
    reason: row.requestReason ?? null,
  };
}

function requestSelect() {
  return {
    id: projectAccessRequests.id,
    userId: projectAccessRequests.userId,
    project: projectAccessRequests.project,
    status: projectAccessRequests.status,
    requestedAt: projectAccessRequests.requestedAt,
    reviewedBy: projectAccessRequests.reviewedBy,
    reviewedAt: projectAccessRequests.reviewedAt,
    reviewNote: projectAccessRequests.reviewNote,
  };
}

function adminRequestSelect() {
  return {
    ...requestSelect(),
    requestReason: projectAccessRequests.requestReason,
    displayName: appUsers.displayName,
    email: appUsers.email,
  };
}

function buildReasonPreview(reason: string): string {
  const collapsed = reason.replace(/\s+/g, ' ').trim();
  const chars = Array.from(collapsed);
  if (chars.length <= MAX_NOTIFICATION_PREVIEW_LENGTH) return collapsed;
  return `${chars.slice(0, MAX_NOTIFICATION_PREVIEW_LENGTH - 1).join('')}…`;
}

async function getRequesterLabel(requesterUserId: string): Promise<string> {
  const [requester] = await db
    .select({ displayName: appUsers.displayName, email: appUsers.email })
    .from(appUsers)
    .where(eq(appUsers.oid, requesterUserId));

  return requester?.displayName || requester?.email || requesterUserId;
}

async function notifySuperAdmins(requesterUserId: string, body: string): Promise<void> {
  const superAdminRows = await db
    .select({ oid: appUsers.oid, email: appUsers.email })
    .from(appUsers);

  const notifyTargets = superAdminRows.filter(
    (row) => row.email && isSuperAdminEmail(row.email) && row.oid !== requesterUserId,
  );

  await Promise.allSettled(
    notifyTargets.map((admin) =>
      createNotification(admin.oid, {
        type: 'user-action',
        title: 'New project access request',
        body,
        link: '/platform-admin',
      }),
    ),
  );
}

async function notifySuperAdminsOfAccessRequests(
  requesterUserId: string,
  createdRequests: ProjectAccessRequest[],
): Promise<void> {
  if (createdRequests.length === 0) return;

  const requesterLabel = await getRequesterLabel(requesterUserId);
  const projectList = createdRequests.map((request) => request.project).join(', ');
  const body =
    createdRequests.length === 1
      ? `${requesterLabel} requested access to ${projectList}.`
      : `${requesterLabel} requested access to ${createdRequests.length} projects: ${projectList}.`;

  await notifySuperAdmins(requesterUserId, body);
}

async function notifySuperAdminsOfFreeTextAccessRequest(
  requesterUserId: string,
  reason: string,
): Promise<void> {
  const requesterLabel = await getRequesterLabel(requesterUserId);
  const preview = buildReasonPreview(reason);
  const body = `${requesterLabel} sent an access request: "${preview}"`;
  await notifySuperAdmins(requesterUserId, body);
}

export async function listCurrentUserAccessRequests(userId: string): Promise<ProjectAccessRequest[]> {
  const rows = await db
    .select(requestSelect())
    .from(projectAccessRequests)
    .where(eq(projectAccessRequests.userId, userId))
    .orderBy(desc(projectAccessRequests.requestedAt));

  return rows.map(toRequest);
}

export async function listRequestableProjectsForUser(userId: string): Promise<PlatformAdminProject[]> {
  const [catalog, assignedProjects, requests] = await Promise.all([
    listProjectCatalog(),
    getAssignmentsForUser(userId),
    listCurrentUserAccessRequests(userId),
  ]);
  const assigned = new Set(assignedProjects.map((project) => project.toLowerCase()));
  const pending = new Set(
    requests
      .filter((request): request is ProjectAccessRequest & { project: string } => (
        request.status === 'pending' && request.project !== null
      ))
      .map((request) => request.project.toLowerCase()),
  );

  return catalog.filter((project) => {
    const key = project.name.toLowerCase();
    return !assigned.has(key) && !pending.has(key);
  });
}

export async function createFreeTextAccessRequest(
  userId: string,
  reason: string,
): Promise<ProjectAccessRequest> {
  const normalized = normalizeAccessRequestReason(reason);
  if (!isValidAccessRequestReason(normalized)) {
    throw new AccessRequestValidationError('reason must be between 1 and 500 characters');
  }

  const [row] = await db
    .insert(projectAccessRequests)
    .values({ userId, project: null, requestReason: normalized })
    .returning(requestSelect());

  const created = toRequest(row);
  try {
    await notifySuperAdminsOfFreeTextAccessRequest(userId, normalized);
  } catch (err) {
    console.error('[projectAccessRequest] Failed to notify super admins:', (err as Error).message);
  }

  return created;
}

export async function createProjectAccessRequests(
  userId: string,
  projects: string[],
): Promise<ProjectAccessRequest[]> {
  const requestedProjects = normalizeProjects(projects);
  if (requestedProjects.length === 0) return [];

  const [catalog, assignedProjects, existingPendingRequests] = await Promise.all([
    listProjectCatalog(),
    getAssignmentsForUser(userId),
    db
      .select({ project: projectAccessRequests.project })
      .from(projectAccessRequests)
      .where(and(eq(projectAccessRequests.userId, userId), eq(projectAccessRequests.status, 'pending'))),
  ]);
  const catalogByName = new Map(catalog.map((project) => [project.name.toLowerCase(), project.name]));
  const assigned = new Set(assignedProjects.map((project) => project.toLowerCase()));
  const pending = new Set(
    existingPendingRequests
      .filter((row): row is { project: string } => row.project !== null)
      .map((row) => row.project.toLowerCase()),
  );
  const projectsToCreate = requestedProjects.flatMap((project) => {
    const key = project.toLowerCase();
    const catalogName = catalogByName.get(key);
    if (!catalogName || assigned.has(key) || pending.has(key)) return [];
    return [catalogName];
  });

  if (projectsToCreate.length === 0) return [];

  const rows = await db
    .insert(projectAccessRequests)
    .values(projectsToCreate.map((project) => ({ userId, project })))
    .onConflictDoNothing()
    .returning(requestSelect());

  const created = rows.map(toRequest);
  try {
    await notifySuperAdminsOfAccessRequests(userId, created);
  } catch (err) {
    console.error('[projectAccessRequest] Failed to notify super admins:', (err as Error).message);
  }

  return created;
}

export async function listPlatformAdminAccessRequests(
  status: ProjectAccessRequestStatus | 'all' = 'pending',
): Promise<PlatformAdminAccessRequest[]> {
  const base = db
    .select(adminRequestSelect())
    .from(projectAccessRequests)
    .innerJoin(appUsers, eq(projectAccessRequests.userId, appUsers.oid));

  const projectOrder = sql`${projectAccessRequests.project} ASC NULLS LAST`;
  const rows = status === 'all'
    ? await base.orderBy(desc(projectAccessRequests.requestedAt), projectOrder, asc(projectAccessRequests.id))
    : await base
      .where(eq(projectAccessRequests.status, status))
      .orderBy(desc(projectAccessRequests.requestedAt), projectOrder, asc(projectAccessRequests.id));

  return rows.map(toAdminRequest);
}

export async function approveProjectAccessRequest(
  requestId: string,
  reviewedBy?: string | null,
  reviewNote?: string | null,
): Promise<PlatformAdminAccessRequest | null> {
  const reviewedAt = new Date().toISOString();

  return db.transaction(async (tx) => {
    const [request] = await tx
      .select(adminRequestSelect())
      .from(projectAccessRequests)
      .innerJoin(appUsers, eq(projectAccessRequests.userId, appUsers.oid))
      .where(eq(projectAccessRequests.id, requestId));

    if (!request || request.status !== 'pending') return null;

    if (request.project !== null) {
      await tx
        .insert(userProjectAssignments)
        .values({
          userId: request.userId,
          project: request.project,
          assignedBy: reviewedBy ?? null,
          assignedAt: reviewedAt,
        })
        .onConflictDoUpdate({
          target: [userProjectAssignments.userId, userProjectAssignments.project],
          set: {
            assignedBy: reviewedBy ?? null,
            assignedAt: reviewedAt,
          },
        });
    }

    await tx
      .update(projectAccessRequests)
      .set({
        status: 'approved',
        reviewedBy: reviewedBy ?? null,
        reviewedAt,
        reviewNote: reviewNote ?? null,
      })
      .where(eq(projectAccessRequests.id, requestId));

    return toAdminRequest({
      ...request,
      status: 'approved',
      reviewedBy: reviewedBy ?? null,
      reviewedAt,
      reviewNote: reviewNote ?? null,
    });
  });
}

export async function rejectProjectAccessRequest(
  requestId: string,
  reviewedBy?: string | null,
  reviewNote?: string | null,
): Promise<PlatformAdminAccessRequest | null> {
  const reviewedAt = new Date().toISOString();

  return db.transaction(async (tx) => {
    const [request] = await tx
      .select(adminRequestSelect())
      .from(projectAccessRequests)
      .innerJoin(appUsers, eq(projectAccessRequests.userId, appUsers.oid))
      .where(eq(projectAccessRequests.id, requestId));

    if (!request || request.status !== 'pending') return null;

    await tx
      .update(projectAccessRequests)
      .set({
        status: 'rejected',
        reviewedBy: reviewedBy ?? null,
        reviewedAt,
        reviewNote: reviewNote ?? null,
      })
      .where(eq(projectAccessRequests.id, requestId));

    return toAdminRequest({
      ...request,
      status: 'rejected',
      reviewedBy: reviewedBy ?? null,
      reviewedAt,
      reviewNote: reviewNote ?? null,
    });
  });
}
