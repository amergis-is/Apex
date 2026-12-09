/**
 * Records an approval decision that came from a Teams card button (Part 4 item #4).
 *
 * It takes the same path as `POST /api/playbooks/runs/:runId/steps/:stepRunId/decision`. The gate
 * type picks the recorder, the legacy path checks `playbooks:run`, and a recorded decision advances
 * the run. The only extra step is the signed token check, which runs first.
 */
import type { TurnContext } from 'botbuilder';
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

/** Verifies the token, then records the decision the token names for `userId`. */
export async function decideGateFromCard(input: {
  token: string;
  userId: string;
  comment?: string;
  now?: number;
}): Promise<GateCardDecisionResult> {
  const claims = verifyGateCardToken(input.token, input.now);
  const useProductionGate = await isProductionGateStepRun(claims.stepRunId);
  if (!useProductionGate) {
    const permissions = await getUserPermissions(input.userId, claims.project);
    if (!permissions.has('playbooks:run')) {
      throw new ApprovalNotPermittedError('You need the playbooks:run permission to decide this approval.');
    }
  }

  const result = useProductionGate
    ? await decideGate({
        project: claims.project,
        runId: claims.runId,
        stepRunId: claims.stepRunId,
        userId: input.userId,
        decision: claims.decision,
        ...(input.comment ? { comment: input.comment } : {}),
      })
    : await submitApprovalDecision({
        stepRunId: claims.stepRunId,
        runId: claims.runId,
        deciderUserId: input.userId,
        decision: claims.decision,
        ...(input.comment ? { note: input.comment } : {}),
      });

  // Same rule as the route: advance only when this call recorded the decision.
  if (result.outcome === 'recorded' && 'stepId' in result && result.stepId) {
    await advanceRun(claims.runId, result.stepId);
  }
  return { decision: claims.decision, outcome: result.outcome };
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
