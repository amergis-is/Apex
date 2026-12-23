/**
 * A user's watch or mute setting for a Playbook (Part 4 item #5, layer 2).
 *
 * Muting hides Run Updates for that Playbook. It never hides Action Required notices, so the
 * notice senders call `listMutedUserIds` only for informational updates.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { playbookDefinitions, userPlaybookSubscriptions } from '../db/schema';
import {
  PLAYBOOK_SUBSCRIPTION_MODES,
  type PlaybookSubscriptionMode,
} from '../../shared/types/playbook';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A subscription request that cannot be saved. `status` is the HTTP status the route should use. */
export class PlaybookSubscriptionError extends Error {
  readonly status: 400 | 404;

  constructor(message: string, status: 400 | 404) {
    super(message);
    this.name = 'PlaybookSubscriptionError';
    this.status = status;
  }
}

async function assertDefinitionInProject(project: string, definitionId: string): Promise<void> {
  // A malformed id is a missing definition, not a database error.
  if (!UUID_PATTERN.test(definitionId)) {
    throw new PlaybookSubscriptionError('Playbook not found in this project.', 404);
  }
  const rows = await db
    .select({ id: playbookDefinitions.id })
    .from(playbookDefinitions)
    .where(and(eq(playbookDefinitions.id, definitionId), eq(playbookDefinitions.project, project)));
  if (rows.length === 0) {
    throw new PlaybookSubscriptionError('Playbook not found in this project.', 404);
  }
}

/** The Playbooks in one project that this user muted. */
export async function listMutedDefinitionIds(input: {
  project: string;
  userId: string;
}): Promise<string[]> {
  const rows = await db
    .select({ definitionId: userPlaybookSubscriptions.definitionId })
    .from(userPlaybookSubscriptions)
    .innerJoin(
      playbookDefinitions,
      eq(playbookDefinitions.id, userPlaybookSubscriptions.definitionId),
    )
    .where(and(
      eq(userPlaybookSubscriptions.userId, input.userId),
      eq(userPlaybookSubscriptions.mode, 'muted'),
      eq(playbookDefinitions.project, input.project),
    ));
  return rows.map((row) => row.definitionId);
}

/** Of the given users, the ones who muted this Playbook. An empty input skips the database. */
export async function listMutedUserIds(
  definitionId: string,
  userIds: readonly string[],
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await db
    .select({ userId: userPlaybookSubscriptions.userId })
    .from(userPlaybookSubscriptions)
    .where(and(
      eq(userPlaybookSubscriptions.definitionId, definitionId),
      eq(userPlaybookSubscriptions.mode, 'muted'),
      inArray(userPlaybookSubscriptions.userId, [...userIds]),
    ));
  return new Set(rows.map((row) => row.userId));
}

function isSubscriptionMode(value: unknown): value is PlaybookSubscriptionMode {
  return typeof value === 'string' && (PLAYBOOK_SUBSCRIPTION_MODES as readonly string[]).includes(value);
}

/** Saves one user's setting for one Playbook. Only the calling user's own row changes. */
export async function setPlaybookSubscriptionMode(input: {
  project: string;
  userId: string;
  definitionId: string;
  mode: unknown;
}): Promise<{ definitionId: string; mode: PlaybookSubscriptionMode }> {
  if (!isSubscriptionMode(input.mode)) {
    throw new PlaybookSubscriptionError('mode must be watching or muted.', 400);
  }
  await assertDefinitionInProject(input.project, input.definitionId);

  await db
    .insert(userPlaybookSubscriptions)
    .values({
      userId: input.userId,
      definitionId: input.definitionId,
      mode: input.mode,
    })
    .onConflictDoUpdate({
      target: [userPlaybookSubscriptions.userId, userPlaybookSubscriptions.definitionId],
      set: { mode: input.mode, updatedAt: sql`now()` },
    });

  return { definitionId: input.definitionId, mode: input.mode };
}
