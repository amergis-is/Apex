/**
 * Tells people a Playbook run ended because a step passed its deadline.
 *
 * The initiator is always told. An approval gate also tells each approver who had not decided.
 */
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/drizzle';
import {
  playbookDefinitions,
  playbookDefinitionVersions,
  playbookGateApprovers,
  playbookRuns,
} from '../db/schema';
import { createNotification } from './notificationService';
import { actingUserId } from './playbookActingUser';
import { listMutedUserIds } from './playbookSubscriptionService';

export async function notifyPlaybookRunExpired(input: {
  runId: string;
  stepRunId: string;
  stepId: string;
  isGate: boolean;
}): Promise<void> {
  const [run] = await db
    .select({
      initiatorUserId: actingUserId,
      definitionId: playbookDefinitions.id,
      name: playbookDefinitions.name,
      graph: playbookDefinitionVersions.graph,
    })
    .from(playbookRuns)
    .innerJoin(playbookDefinitionVersions, eq(playbookDefinitionVersions.id, playbookRuns.definitionVersionId))
    .innerJoin(playbookDefinitions, eq(playbookDefinitions.id, playbookDefinitionVersions.definitionId))
    .where(eq(playbookRuns.id, input.runId))
    .limit(1);
  if (!run) return;

  const nodeId = input.stepId.split('#')[0];
  const stepName = run.graph?.nodes?.find((node) => node.id === nodeId)?.title?.trim() || nodeId;
  const recipients = new Set([run.initiatorUserId]);
  // Undecided approvers were waiting on a decision, so their notice is an action. The initiator's
  // is an update. Someone who is both gets the action.
  const actionRecipients = new Set<string>();
  const { isGate } = input;
  if (isGate) {
    const undecided = await db
      .select({ userId: playbookGateApprovers.approverUserId })
      .from(playbookGateApprovers)
      .where(and(
        eq(playbookGateApprovers.stepRunId, input.stepRunId),
        isNull(playbookGateApprovers.decision),
      ));
    for (const approver of undecided) {
      recipients.add(approver.userId);
      actionRecipients.add(approver.userId);
    }
  }

  const body = isGate
    ? `No one decided "${stepName}" before its deadline, so the run ended. The steps after it did not run.`
    : `"${stepName}" did not finish before its deadline, so the run ended. The steps after it did not run.`;
  // A user who muted this Playbook skips the informational notice. Action notices are never muted.
  const informational = [...recipients].filter((userId) => !actionRecipients.has(userId));
  const muted = await listMutedUserIds(run.definitionId, informational);
  const results = await Promise.allSettled([...recipients]
    .filter((userId) => actionRecipients.has(userId) || !muted.has(userId))
    .map((userId) =>
    createNotification(
      userId,
      {
        type: actionRecipients.has(userId) ? 'playbook-action' : 'playbook-update',
        title: `Playbook run expired: ${run.name}`,
        body,
        link: `/playbooks/runs/${input.runId}`,
      },
      { dedupeKey: `playbook-expired:${input.runId}:${userId}` },
    ),
  ));
  for (const result of results) {
    if (result.status === 'rejected') {
      console.warn(`[playbook] expiry notification failed for run ${input.runId}:`, result.reason);
    }
  }
}
