/**
 * Per-playbook lifecycle notification rules (Part 4 item #5, layer 1).
 *
 * An author saves a list of rules for a Playbook. Each rule names an event, a recipient, and the
 * channels to use. When the event happens on a run, the matching rules send one notification to each
 * recipient. A recipient named by two rules gets one notification with the channels of both.
 *
 * These rules add to the existing gate and expiry notices. They do not replace them. A Playbook with
 * no rules sends nothing new.
 */
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { playbookDefinitions, playbookNotificationRules } from '../db/schema';
import {
  PLAYBOOK_NOTIFICATION_EVENT_KINDS,
  PLAYBOOK_NOTIFICATION_RECIPIENT_KINDS,
  type NotifyChannel,
  type PlaybookNotificationEventKind,
  type PlaybookNotificationRecipientKind,
  type PlaybookNotificationRule,
  type PlaybookNotificationRuleInput,
} from '../../shared/types/playbook';
import type { NotificationType } from '../../shared/types/notification';
import { createNotification } from './notificationService';
import { listMutedUserIds } from './playbookSubscriptionService';
import {
  listProjectGroupMemberIds,
  loadRunNotificationContext,
  type PlaybookRunNotificationContext,
} from './playbookNotificationRecipients';

const MAX_RULES_PER_DEFINITION = 50;
const ALL_CHANNELS: NotifyChannel[] = ['in_app', 'teams'];
const CHANNEL_VALUES: readonly NotifyChannel[] = ALL_CHANNELS;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A rule the author sent that cannot be saved. `status` is the HTTP status the route should use. */
export class PlaybookNotificationRuleError extends Error {
  readonly status: 400 | 404;

  constructor(message: string, status: 400 | 404) {
    super(message);
    this.name = 'PlaybookNotificationRuleError';
    this.status = status;
  }
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === 'string' && (values as readonly string[]).includes(value);
}

function invalid(message: string): PlaybookNotificationRuleError {
  return new PlaybookNotificationRuleError(message, 400);
}

function normalizeRule(raw: unknown, index: number): PlaybookNotificationRuleInput {
  const label = `Rule ${index + 1}`;
  if (typeof raw !== 'object' || raw === null) {
    throw invalid(`${label} must be an object.`);
  }

  const rule = raw as Record<string, unknown>;
  const eventKind = rule.eventKind;
  const recipientKind = rule.recipientKind;
  if (!isOneOf(PLAYBOOK_NOTIFICATION_EVENT_KINDS, eventKind)) {
    throw invalid(`${label} has an unknown eventKind.`);
  }
  if (!isOneOf(PLAYBOOK_NOTIFICATION_RECIPIENT_KINDS, recipientKind)) {
    throw invalid(`${label} has an unknown recipientKind.`);
  }

  let recipientTarget: string | null = null;
  if (recipientKind === 'specific_user' || recipientKind === 'project_group') {
    if (typeof rule.recipientTarget !== 'string' || rule.recipientTarget.trim() === '') {
      throw invalid(`${label} needs a recipientTarget for ${recipientKind}.`);
    }
    recipientTarget = rule.recipientTarget.trim();
  } else if (rule.recipientTarget !== undefined && rule.recipientTarget !== null) {
    throw invalid(`${label} must not set recipientTarget for ${recipientKind}.`);
  }

  const channelsInput = rule.channels ?? ALL_CHANNELS;
  if (
    !Array.isArray(channelsInput) ||
    channelsInput.length === 0 ||
    !channelsInput.every((channel) => isOneOf(CHANNEL_VALUES, channel))
  ) {
    throw invalid(`${label} needs one or more channels from in_app and teams.`);
  }

  if (rule.enabled !== undefined && typeof rule.enabled !== 'boolean') {
    throw invalid(`${label} enabled must be true or false.`);
  }

  return {
    eventKind,
    recipientKind,
    recipientTarget,
    channels: [...new Set(channelsInput as NotifyChannel[])],
    enabled: rule.enabled ?? true,
  };
}

/** Checks a rule list from a request body. Throws a 400 error for the first bad rule. */
export function normalizeNotificationRules(input: unknown): PlaybookNotificationRuleInput[] {
  if (!Array.isArray(input)) {
    throw invalid('rules must be a list.');
  }
  if (input.length > MAX_RULES_PER_DEFINITION) {
    throw invalid(`A Playbook can have at most ${MAX_RULES_PER_DEFINITION} notification rules.`);
  }
  return input.map((raw, index) => normalizeRule(raw, index));
}

async function assertDefinitionInProject(project: string, definitionId: string): Promise<void> {
  // A malformed id is a missing definition, not a database error.
  if (!UUID_PATTERN.test(definitionId)) {
    throw new PlaybookNotificationRuleError('Playbook not found in this project.', 404);
  }
  const rows = await db
    .select({ id: playbookDefinitions.id })
    .from(playbookDefinitions)
    .where(and(eq(playbookDefinitions.id, definitionId), eq(playbookDefinitions.project, project)));
  if (rows.length === 0) {
    throw new PlaybookNotificationRuleError('Playbook not found in this project.', 404);
  }
}

export async function listPlaybookNotificationRules(input: {
  project: string;
  definitionId: string;
}): Promise<PlaybookNotificationRule[]> {
  await assertDefinitionInProject(input.project, input.definitionId);

  const rows = await db
    .select()
    .from(playbookNotificationRules)
    .where(eq(playbookNotificationRules.definitionId, input.definitionId))
    .orderBy(asc(playbookNotificationRules.createdAt));

  return rows.map((row) => ({
    id: row.id,
    eventKind: row.eventKind,
    recipientKind: row.recipientKind,
    recipientTarget: row.recipientTarget,
    channels: row.channels,
    enabled: row.enabled,
  }));
}

/** Replaces every rule for the Playbook in one transaction. An empty list clears them all. */
export async function replacePlaybookNotificationRules(input: {
  project: string;
  definitionId: string;
  rules: unknown;
}): Promise<PlaybookNotificationRule[]> {
  const rules = normalizeNotificationRules(input.rules);
  await assertDefinitionInProject(input.project, input.definitionId);

  await db.transaction(async (tx) => {
    await tx
      .delete(playbookNotificationRules)
      .where(eq(playbookNotificationRules.definitionId, input.definitionId));

    if (rules.length > 0) {
      await tx.insert(playbookNotificationRules).values(
        rules.map((rule) => ({
          definitionId: input.definitionId,
          eventKind: rule.eventKind,
          recipientKind: rule.recipientKind,
          recipientTarget: rule.recipientTarget,
          channels: rule.channels,
          enabled: rule.enabled,
        })),
      );
    }
  });

  return listPlaybookNotificationRules(input);
}

export interface PlaybookLifecycleEvent {
  eventKind: PlaybookNotificationEventKind;
  runId: string;
  /** Set for `gate_waiting` and `run_expired`. Each step gets its own notice. */
  stepRunId?: string;
  /** Graph step id, for the step's title in the notice. May include a `#` loop suffix. */
  stepId?: string;
}

async function resolveRuleRecipients(
  rule: { recipientKind: PlaybookNotificationRecipientKind; recipientTarget: string | null },
  run: PlaybookRunNotificationContext,
): Promise<string[]> {
  switch (rule.recipientKind) {
    case 'initiator':
      return [run.initiatorUserId];
    case 'owner':
      return [run.ownerUserId];
    case 'specific_user':
      return rule.recipientTarget ? [rule.recipientTarget] : [];
    case 'project_group':
      return rule.recipientTarget
        ? listProjectGroupMemberIds(run.project, rule.recipientTarget)
        : [];
  }
}

function lifecycleMessage(
  event: PlaybookLifecycleEvent,
  run: PlaybookRunNotificationContext,
): { type: NotificationType; title: string; body: string } {
  const nodeId = event.stepId?.split('#')[0];
  const stepName =
    run.graph.nodes.find((node) => node.id === nodeId)?.title?.trim() || 'A step';
  switch (event.eventKind) {
    case 'gate_waiting':
      return {
        type: 'playbook-action',
        title: `Approval needed: ${run.definitionName}`,
        body: `"${stepName}" is waiting for a decision.`,
      };
    case 'run_failed':
      return {
        type: 'playbook-update',
        title: `Playbook run failed: ${run.definitionName}`,
        body: 'The run stopped before every step finished.',
      };
    case 'run_expired':
      return {
        type: 'playbook-update',
        title: `Playbook run expired: ${run.definitionName}`,
        body: `"${stepName}" passed its deadline, so the run ended.`,
      };
    case 'run_completed':
      return {
        type: 'playbook-update',
        title: `Playbook run completed: ${run.definitionName}`,
        body: 'Every step finished.',
      };
  }
}

/**
 * Sends the rule-based notices for one lifecycle event. Returns how many people were told.
 *
 * Best-effort, like the expiry and gate notices. A failure is logged and not thrown, so a notice
 * problem cannot stop a run from moving on. Callers do not need their own catch.
 */
export async function dispatchPlaybookLifecycleNotifications(
  event: PlaybookLifecycleEvent,
): Promise<number> {
  try {
    const run = await loadRunNotificationContext(event.runId);
    if (!run) return 0;

    const rules = await db
      .select()
      .from(playbookNotificationRules)
      .where(and(
        eq(playbookNotificationRules.definitionId, run.definitionId),
        eq(playbookNotificationRules.eventKind, event.eventKind),
        eq(playbookNotificationRules.enabled, true),
      ));
    if (rules.length === 0) return 0;

    // One notification per person, carrying the channels of every rule that names them.
    const channelsByUser = new Map<string, Set<NotifyChannel>>();
    for (const rule of rules) {
      for (const userId of await resolveRuleRecipients(rule, run)) {
        const channels = channelsByUser.get(userId) ?? new Set<NotifyChannel>();
        for (const channel of rule.channels) channels.add(channel);
        channelsByUser.set(userId, channels);
      }
    }

    const message = lifecycleMessage(event, run);
    // Run Updates are informational, so a user who muted this Playbook gets none of them.
    // Action Required notices are never muted.
    if (message.type === 'playbook-update') {
      const muted = await listMutedUserIds(run.definitionId, [...channelsByUser.keys()]);
      for (const userId of muted) channelsByUser.delete(userId);
    }

    const stepKey = event.stepRunId ?? 'run';
    const results = await Promise.allSettled(
      [...channelsByUser].map(([userId, channels]) =>
        createNotification(
          userId,
          {
            type: message.type,
            title: message.title,
            body: message.body,
            link: `/playbooks/runs/${event.runId}`,
          },
          {
            channels: [...channels],
            dedupeKey: `playbook-rule:${event.eventKind}:${event.runId}:${stepKey}:${userId}`,
          },
        ),
      ),
    );

    let told = 0;
    for (const result of results) {
      if (result.status === 'fulfilled') {
        told += 1;
      } else {
        console.warn(`[playbook] lifecycle notification failed for run ${event.runId}:`, result.reason);
      }
    }
    return told;
  } catch (error) {
    console.warn(
      `[playbook] lifecycle notification ${event.eventKind} failed for run ${event.runId}:`,
      error instanceof Error ? error.message : String(error),
    );
    return 0;
  }
}
