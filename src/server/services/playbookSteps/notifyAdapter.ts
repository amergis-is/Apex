/**
 * The `notify` step type.
 *
 * Its asserted effect is the durable notification row, not the delivery. That distinction is the
 * whole of TBI-019 and it matters more than it looks: an unconfigured Teams webhook must not make a
 * healthy step appear to have failed, and `writes-apex` in the taxonomy FEAT-008 builds means
 * exactly this — the row is the artifact, the push is a courtesy.
 *
 * `createNotification` already draws that line for us. It writes the row, waits for the Teams send
 * when the step asks for it (the send never rejects, and reports `not_installed` or `failed`
 * instead), and pushes over SSE through a function that prunes
 * dead connections rather than throwing. So the adapter deliberately adds no error handling of its
 * own: if `createNotification` rejects, the row write genuinely failed and the step genuinely
 * failed. Wrapping it in a catch here would hide a real database error behind a "delivery is
 * best-effort" comment.
 *
 * Non-suspending, so it completes in the same tick it starts and declares no deadline.
 */
import { createNotification } from '../notificationService';
import {
  listProjectGroupMemberIds,
  loadRunNotificationContext,
} from '../playbookNotificationRecipients';
import { parseStepInput, parseStepOutput } from './descriptorValidation';
import { completeStepRun, PlaybookStepExecutionContext, PlaybookStepOutcome } from './stepRuns';
import { PlaybookStepBlockedError } from './stepBlocked';
import type {
  NotifyChannel,
  NotifyStepConfig,
  NotifyStepDelivery,
} from '../../../shared/types/playbook';

const STEP_TYPE = 'notify';
const DEFAULT_CHANNELS: NotifyChannel[] = ['in_app', 'teams'];

/**
 * Resolves who receives the notification. A group resolves to its members in the run's project.
 * Each member gets their own row, so each one can read, mark, and dismiss it independently.
 */
async function resolveRecipientUserIds(
  config: NotifyStepConfig,
  context: PlaybookStepExecutionContext
): Promise<string[]> {
  const kind = config.recipientKind ?? (config.recipientUserId ? 'user' : 'initiator');

  /*
   * Defaults to the initiator because they are the only identity Phase 0 can resolve (BR-003).
   * Recipient-pool resolution arrives with the approver pool in Epic 3, and inventing a narrower
   * rule now would be a second thing to unpick then.
   */
  if (kind === 'initiator') {
    return [context.initiatorUserId];
  }

  if (kind === 'owner') {
    const run = await loadRunNotificationContext(context.runId);
    if (!run) {
      throw new Error(`Notify step cannot find run "${context.runId}" to resolve its owner.`);
    }
    return [run.ownerUserId];
  }

  if (kind === 'user') {
    if (!config.recipientUserId) {
      throw new Error('Notify step recipientKind is "user" but no recipientUserId is set.');
    }
    return [config.recipientUserId];
  }

  if (!config.groupName) {
    throw new Error('Notify step recipientKind is "group" but no groupName is set.');
  }

  const userIds = await listProjectGroupMemberIds(context.project, config.groupName);
  if (userIds.length === 0) {
    // An empty group is a configuration problem. No one was told yet, so the step can run again.
    throw new PlaybookStepBlockedError(`Notify group "${config.groupName}" has no members in ${context.project}.`);
  }
  return userIds;
}

export async function executeNotifyStep(
  context: PlaybookStepExecutionContext
): Promise<PlaybookStepOutcome> {
  const config = parseStepInput<NotifyStepConfig>(STEP_TYPE, context.config);
  const channels = config.channels ?? DEFAULT_CHANNELS;
  const recipientUserIds = await resolveRecipientUserIds(config, context);

  const deliveries: NotifyStepDelivery[] = [];
  for (const recipientUserId of recipientUserIds) {
    const notification = await createNotification(
      recipientUserId,
      {
        // 'background' rather than 'system': this row is produced by background workflow execution,
        // which is what the existing type means, and it inherits the user's preference for that class.
        type: 'background',
        title: config.title,
        body: config.body,
        link: config.link,
      },
      // Wait for the Teams send so each delivery can say whether the person got it.
      { channels, awaitTeams: channels.includes('teams') }
    );

    deliveries.push({
      recipientUserId,
      notificationId: notification.id,
      teamsRequested: channels.includes('teams'),
      ...(notification.teamsResult ? { teamsResult: notification.teamsResult } : {}),
    });
  }

  // The first delivery also fills the top-level fields, so readers from before groups still work.
  const [first] = deliveries;
  const output = parseStepOutput(STEP_TYPE, {
    notificationId: first.notificationId,
    recipientUserId: first.recipientUserId,
    deliveries,
  });

  await completeStepRun({ stepRunId: context.stepRunId, output });

  return { kind: 'completed', output };
}
