import { and, count, desc, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { db } from '../db/drizzle';
import { notifications, notificationPreferences } from '../db/schema';
import type {
  AppNotification,
  NotificationPreference,
  NotificationType,
  NotificationSseEvent,
} from '../../shared/types/notification';
import type { NotifyChannel, NotifyTeamsResult } from '../../shared/types/playbook';
import { TOAST_OFF_BY_DEFAULT } from '../../shared/types/notification';
import { deliverPlaybookTeamsMessage } from './playbookConnectorRegistry';
import type { GateCardTokens } from './playbookGateCardToken';
import type { TeamsSendOptions } from './teamsBotService';
import { writeSseEvent } from '../utils/sseResponse';

// ── SSE Connection Manager ────────────────────────────────────────────────────

const connections = new Map<string, Set<Response>>();

function subscribe(userId: string, res: Response): void {
  let userSet = connections.get(userId);
  if (!userSet) {
    userSet = new Set();
    connections.set(userId, userSet);
  }
  userSet.add(res);
}

function unsubscribe(userId: string, res: Response): void {
  const userSet = connections.get(userId);
  if (!userSet) return;
  userSet.delete(res);
  if (userSet.size === 0) connections.delete(userId);
}

function pushToUser(userId: string, event: NotificationSseEvent): void {
  const userSet = connections.get(userId);
  if (!userSet) return;
  const dead: Response[] = [];
  for (const res of userSet) {
    if (!writeSseEvent(res, event)) {
      dead.push(res);
    }
  }
  for (const res of dead) {
    userSet.delete(res);
  }
  if (userSet.size === 0) connections.delete(userId);
}

// ── Row → shared type mapper ──────────────────────────────────────────────────

/** The Teams options a caller asked for. Undefined keeps the plain connector call. */
function teamsSendOptions(
  options:
    | {
        teamsGateTokens?: GateCardTokens;
        teamsSummary?: string;
        onTeamsSent?: TeamsSendOptions['onSent'];
      }
    | undefined,
): TeamsSendOptions | undefined {
  if (
    !options ||
    (!options.teamsGateTokens && !options.teamsSummary && !options.onTeamsSent)
  ) {
    return undefined;
  }
  return {
    ...(options.teamsGateTokens ? { gateTokens: options.teamsGateTokens } : {}),
    ...(options.teamsSummary ? { summary: options.teamsSummary } : {}),
    ...(options.onTeamsSent ? { onSent: options.onTeamsSent } : {}),
  };
}

function toAppNotification(row: typeof notifications.$inferSelect): AppNotification {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type as NotificationType,
    title: row.title,
    body: row.body,
    link: row.link,
    read: row.read,
    createdAt: row.createdAt,
    // Only the prefix is checked here. The decision endpoint checks that the key belongs to the caller.
    ...(row.dedupeKey?.startsWith('playbook-gate:') ? { canDecideInline: true } : {}),
  };
}

function toNotificationPreference(row: typeof notificationPreferences.$inferSelect): NotificationPreference {
  return {
    id: row.id,
    userId: row.userId,
    notificationType: row.notificationType as NotificationType,
    enabled: row.enabled,
    toastEnabled: row.toastEnabled,
    updatedAt: row.updatedAt,
  };
}

// ── Notification CRUD ─────────────────────────────────────────────────────────

export async function createNotification(
  userId: string,
  payload: { type: NotificationType; title: string; body?: string; link?: string },
  options?: {
    dedupeKey?: string;
    channels?: NotifyChannel[];
    awaitTeams?: boolean;
    /** Approve and Reject tokens for a Playbook approval card. Teams only. */
    teamsGateTokens?: GateCardTokens;
    /** Short preview of the gated step's output, shown on a Teams approval card. Teams only. */
    teamsSummary?: string;
    /** Receives the Teams activity id once the card is sent. Teams only. */
    onTeamsSent?: TeamsSendOptions['onSent'];
  },
): Promise<AppNotification & { teamsResult?: NotifyTeamsResult }> {
  const dedupeKey = options?.dedupeKey ?? null;
  // Omitted means every channel, which is the behavior every existing caller relies on.
  const sendTeams = options?.channels ? options.channels.includes('teams') : true;

  if (dedupeKey) {
    const existing = await db.query.notifications.findFirst({
      where: eq(notifications.dedupeKey, dedupeKey),
    });
    if (existing) {
      return toAppNotification(existing);
    }
  }

  let row: typeof notifications.$inferSelect;
  try {
    const inserted = await db
      .insert(notifications)
      .values({
        userId,
        type: payload.type,
        title: payload.title,
        body: payload.body ?? null,
        link: payload.link ?? null,
        dedupeKey,
      })
      .returning();
    row = inserted[0];
  } catch (err) {
    // Race: concurrent insert with the same dedupe key — return the winner without re-pushing.
    if (dedupeKey) {
      const existing = await db.query.notifications.findFirst({
        where: eq(notifications.dedupeKey, dedupeKey),
      });
      if (existing) {
        return toAppNotification(existing);
      }
    }
    throw err;
  }

  const notification = toAppNotification(row);

  const pref = await db.query.notificationPreferences.findFirst({
    where: and(
      eq(notificationPreferences.userId, userId),
      eq(notificationPreferences.notificationType, payload.type),
    ),
  });

  const enabled = pref?.enabled ?? true;
  const toastEnabled = pref?.toastEnabled ?? !TOAST_OFF_BY_DEFAULT.has(payload.type);

  if (enabled) {
    pushToUser(userId, {
      type: 'notification',
      notification,
      toast: toastEnabled,
    });
  }

  const teamsOptions = teamsSendOptions(options);
  if (sendTeams && options?.awaitTeams) {
    // The caller wants the outcome, so the Teams send finishes before this returns.
    const teamsResult = await deliverPlaybookTeamsMessage(userId, notification, teamsOptions);
    return { ...notification, teamsResult };
  }
  if (sendTeams) {
    void deliverPlaybookTeamsMessage(userId, notification, teamsOptions);
  }

  return notification;
}

export async function getNotifications(
  userId: string,
  opts: { limit?: number; offset?: number } = {},
): Promise<AppNotification[]> {
  const rows = await db
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(opts.limit ?? 20)
    .offset(opts.offset ?? 0);

  return rows.map(toAppNotification);
}

export async function markAsRead(userId: string, notificationId: string): Promise<void> {
  await db
    .update(notifications)
    .set({ read: true })
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, userId)));
}

export async function markAllAsRead(userId: string): Promise<void> {
  await db
    .update(notifications)
    .set({ read: true })
    .where(and(eq(notifications.userId, userId), eq(notifications.read, false)));
}

export async function getUnreadCount(userId: string): Promise<number> {
  const [result] = await db
    .select({ value: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), eq(notifications.read, false)));

  return result?.value ?? 0;
}

// ── Preference Management ─────────────────────────────────────────────────────

export async function getPreferences(userId: string): Promise<NotificationPreference[]> {
  const rows = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId));

  return rows.map(toNotificationPreference);
}

export async function upsertPreference(
  userId: string,
  notificationType: NotificationType,
  updates: { enabled?: boolean; toastEnabled?: boolean },
): Promise<void> {
  const set: Record<string, unknown> = { updatedAt: new Date().toISOString() };
  if (updates.enabled !== undefined) set.enabled = updates.enabled;
  if (updates.toastEnabled !== undefined) set.toastEnabled = updates.toastEnabled;

  await db
    .insert(notificationPreferences)
    .values({
      userId,
      notificationType,
      enabled: updates.enabled ?? true,
      toastEnabled: updates.toastEnabled ?? true,
      updatedAt: new Date().toISOString(),
    })
    .onConflictDoUpdate({
      target: [notificationPreferences.userId, notificationPreferences.notificationType],
      set,
    });
}

export { subscribe, unsubscribe };
