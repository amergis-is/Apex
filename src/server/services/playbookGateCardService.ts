/**
 * Records an approval decision that came from a Teams card button or an in-app bell button
 * (Part 4 item #4).
 *
 * Both entry points take the same path as `POST /api/playbooks/runs/:runId/steps/:stepRunId/decision`.
 * The gate type picks the recorder, the legacy path checks `playbooks:run`, and a recorded decision
 * advances the run. The Teams entry adds a signed token check. The bell entry adds a notification
 * ownership check.
 */
import type { TurnContext } from 'botbuilder';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { notifications, playbookRuns, playbookStepRuns } from '../db/schema';
import { advanceRun } from './playbookAdvanceService';
import { decideGate, isProductionGateStepRun } from './playbookGateService';
import {
  ApprovalNotPermittedError,
  submitApprovalDecision,
} from './playbookSteps/approvalGateAdapter';
import { getUserPermissions } from './rbacService';
import {
  GateCardTokenError,
  verifyGateCardToken,
  type GateCardDecision,
  type GateCardSubmitValue,
} from './playbookGateCardToken';

export interface GateCardDecisionResult {
  decision: GateCardDecision;
  outcome: 'recorded' | 'already-decided';
}

/** A bell request names a notification that is not a pending approval for this user. */
export class GateNotificationError extends Error {
  readonly status = 404;

  constructor(message: string) {
    super(message);
    this.name = 'GateNotificationError';
  }
}

const GATE_KEY_PREFIX = 'playbook-gate:';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The step run an approval notification belongs to. The key has the form
 * `playbook-gate:<stepRunId>:<userId>`, written by `notifyApprovers`. Returns null for any other
 * notification, or one that was written for a different user.
 */
export function gateStepRunIdFromDedupeKey(dedupeKey: string | null, userId: string): string | null {
  if (!dedupeKey?.startsWith(GATE_KEY_PREFIX)) return null;
  const rest = dedupeKey.slice(GATE_KEY_PREFIX.length);
  const suffix = `:${userId}`;
  if (!rest.endsWith(suffix)) return null;
  const stepRunId = rest.slice(0, -suffix.length);
  return UUID_PATTERN.test(stepRunId) ? stepRunId : null;
}

/** Records the decision for `userId` on one gate, then advances the run when this call recorded it. */
export async function recordGateDecision(input: {
  project: string;
  runId: string;
  stepRunId: string;
  decision: GateCardDecision;
  userId: string;
  comment?: string;
}): Promise<GateCardDecisionResult> {
  const useProductionGate = await isProductionGateStepRun(input.stepRunId);
  if (!useProductionGate) {
    const permissions = await getUserPermissions(input.userId, input.project);
    if (!permissions.has('playbooks:run')) {
      throw new ApprovalNotPermittedError('You need the playbooks:run permission to decide this approval.');
    }
  }

  const result = useProductionGate
    ? await decideGate({
        project: input.project,
        runId: input.runId,
        stepRunId: input.stepRunId,
        userId: input.userId,
        decision: input.decision,
        ...(input.comment ? { comment: input.comment } : {}),
      })
    : await submitApprovalDecision({
        stepRunId: input.stepRunId,
        runId: input.runId,
        deciderUserId: input.userId,
        decision: input.decision,
        ...(input.comment ? { note: input.comment } : {}),
      });

  // Same rule as the route: advance only when this call recorded the decision.
  if (result.outcome === 'recorded' && 'stepId' in result && result.stepId) {
    await advanceRun(input.runId, result.stepId);
  }
  return { decision: input.decision, outcome: result.outcome };
}

/** Verifies the token, then records the decision the token names for `userId`. */
export async function decideGateFromCard(input: {
  token: string;
  userId: string;
  comment?: string;
  now?: number;
}): Promise<GateCardDecisionResult> {
  const claims = verifyGateCardToken(input.token, input.now);
  return recordGateDecision({
    project: claims.project,
    runId: claims.runId,
    stepRunId: claims.stepRunId,
    decision: claims.decision,
    userId: input.userId,
    ...(input.comment ? { comment: input.comment } : {}),
  });
}

/**
 * Records a decision from the in-app bell. The notification must belong to `userId` and must be an
 * approval key. The notification is marked read after the decision, so the row drops its buttons.
 */
export async function decideGateFromNotification(input: {
  notificationId: string;
  userId: string;
  decision: GateCardDecision;
}): Promise<GateCardDecisionResult> {
  if (!UUID_PATTERN.test(input.notificationId)) {
    throw new GateNotificationError('This notification is not a pending approval for you.');
  }
  const [notice] = await db
    .select({ dedupeKey: notifications.dedupeKey })
    .from(notifications)
    .where(and(eq(notifications.id, input.notificationId), eq(notifications.userId, input.userId)))
    .limit(1);
  const stepRunId = notice ? gateStepRunIdFromDedupeKey(notice.dedupeKey, input.userId) : null;
  if (!stepRunId) {
    throw new GateNotificationError('This notification is not a pending approval for you.');
  }

  const [step] = await db
    .select({ runId: playbookStepRuns.runId, project: playbookRuns.project })
    .from(playbookStepRuns)
    .innerJoin(playbookRuns, eq(playbookRuns.id, playbookStepRuns.runId))
    .where(eq(playbookStepRuns.id, stepRunId))
    .limit(1);
  if (!step) {
    throw new GateNotificationError('This approval no longer exists.');
  }

  const result = await recordGateDecision({
    project: step.project,
    runId: step.runId,
    stepRunId,
    decision: input.decision,
    userId: input.userId,
  });
  await db
    .update(notifications)
    .set({ read: true })
    .where(and(eq(notifications.id, input.notificationId), eq(notifications.userId, input.userId)));
  return result;
}

/**
 * Handles a button press from Teams. Replaces the card with the outcome, so nobody presses it twice.
 * Refusals go back to the approver as a plain reply. Nothing here throws to the bot framework.
 */
export async function handleGateCardSubmit(
  context: TurnContext,
  input: {
    userId: string | null;
    value: GateCardSubmitValue;
    replyToId?: string;
    displayName?: string;
  },
): Promise<void> {
  if (!input.userId) {
    await context.sendActivity('Apex could not identify your Teams account. Use the run console instead.');
    return;
  }

  const note = typeof input.value.decisionNote === 'string' ? input.value.decisionNote.trim() : '';
  try {
    const result = await decideGateFromCard({
      token: input.value.token,
      userId: input.userId,
      ...(note ? { comment: note } : {}),
    });
    const who = input.displayName?.trim() || 'an approver';
    const text = result.outcome === 'already-decided'
      ? 'This approval was already decided.'
      : `${result.decision === 'approved' ? 'Approved' : 'Rejected'} by ${who} · ${new Date().toLocaleString()}`;
    await replaceCardWithText(context, input.replyToId, text);
  } catch (error) {
    if (error instanceof GateCardTokenError || error instanceof ApprovalNotPermittedError) {
      await context.sendActivity(error.message);
      return;
    }
    console.error('[playbookGateCardService] Could not record a decision from a Teams card:', error);
    await context.sendActivity('Apex could not record that decision. Try again in the run console.');
  }
}

async function replaceCardWithText(context: TurnContext, replyToId: string | undefined, text: string): Promise<void> {
  if (!replyToId) {
    await context.sendActivity(text);
    return;
  }
  // An empty attachment list removes the card, so only the outcome text stays in the chat.
  await context.updateActivity({ id: replyToId, type: 'message', text, attachments: [] });
}
