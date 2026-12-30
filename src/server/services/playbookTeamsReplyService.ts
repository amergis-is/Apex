/**
 * Routes a plain text message from Teams to an interactive Agent task (Part 4 item #4).
 *
 * A reply to a chat-request message goes to the step that message named. Any other text goes to
 * the person's only open chat. With several open chats and no reply target, the bot asks the
 * person to reply to the right card. Nothing reaches the agent unless one step is open.
 */
import type { TurnContext } from 'botbuilder';
import { eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { playbookStepRuns, playbookTeamsThreads } from '../db/schema';
import {
  AgentTaskChatError,
  decideInteractiveProposal,
  sendInteractiveTurn,
} from './playbookSteps/agentTaskChat';
import { advanceRun } from './playbookAdvanceService';
import {
  GateCardTokenError,
  verifyProposalCardToken,
  type ProposalCardSubmitValue,
} from './playbookGateCardToken';

export type TeamsReplyTarget =
  | { kind: 'step'; runId: string; stepRunId: string }
  | { kind: 'closed' }
  | { kind: 'ambiguous'; count: number }
  | { kind: 'none' };

/** Picks the step a Teams text reply is for. Reads only the rows that belong to `userOid`. */
export async function resolveTeamsReplyTarget(userOid: string, replyToId?: string): Promise<TeamsReplyTarget> {
  const rows = await db
    .select({
      teamsActivityId: playbookTeamsThreads.teamsActivityId,
      runId: playbookTeamsThreads.runId,
      stepRunId: playbookTeamsThreads.stepRunId,
      status: playbookStepRuns.status,
    })
    .from(playbookTeamsThreads)
    .innerJoin(playbookStepRuns, eq(playbookStepRuns.id, playbookTeamsThreads.stepRunId))
    .where(eq(playbookTeamsThreads.userOid, userOid));

  if (replyToId) {
    const repliedTo = rows.find((row) => row.teamsActivityId === replyToId);
    if (repliedTo) {
      // A reply to a card for a step that has closed must not reach a different open chat.
      return repliedTo.status === 'suspended'
        ? { kind: 'step', runId: repliedTo.runId, stepRunId: repliedTo.stepRunId }
        : { kind: 'closed' };
    }
  }

  const openSteps = new Map(
    rows.filter((row) => row.status === 'suspended').map((row) => [row.stepRunId, row]),
  );
  if (openSteps.size === 0) return { kind: 'none' };
  if (openSteps.size > 1) return { kind: 'ambiguous', count: openSteps.size };
  const [only] = openSteps.values();
  return { kind: 'step', runId: only.runId, stepRunId: only.stepRunId };
}

/**
 * Records the assignee's decision on an interactive proposal. The token names the step and the
 * decision. The assignee check runs inside `decideInteractiveProposal`, as it does for the run
 * console. The run advances only on an approval, the same rule as the route.
 */
export async function decideProposalFromCard(input: {
  token: string;
  userId: string;
  feedback?: string;
  now?: number;
}): Promise<{ decision: 'approved' | 'rejected'; outcome: 'recorded' | 'already-decided' }> {
  const claims = verifyProposalCardToken(input.token, input.now);
  const result = await decideInteractiveProposal({
    runId: claims.runId,
    stepRunId: claims.stepRunId,
    userId: input.userId,
    decision: claims.decision,
    ...(input.feedback ? { feedback: input.feedback } : {}),
  });
  if (result.outcome === 'recorded' && result.stepId && claims.decision === 'approved') {
    await advanceRun(claims.runId, result.stepId);
  }
  return { decision: claims.decision, outcome: result.outcome };
}

/**
 * Handles a press on an Accept or Send back button. The card is replaced with the outcome, so it
 * cannot be pressed twice. A refusal goes back to the person as a plain reply.
 */
export async function handleProposalCardSubmit(
  context: TurnContext,
  input: {
    userId: string | null;
    value: ProposalCardSubmitValue;
    replyToId?: string;
    displayName?: string;
  },
): Promise<void> {
  if (!input.userId) {
    await context.sendActivity('Apex could not identify your Teams account. Use the run console instead.');
    return;
  }
  const feedback = typeof input.value.feedback === 'string' ? input.value.feedback.trim() : '';
  try {
    const result = await decideProposalFromCard({
      token: input.value.token,
      userId: input.userId,
      feedback,
    });
    const who = input.displayName?.trim() || 'the assignee';
    const stamp = new Date().toLocaleString();
    const text = result.outcome === 'already-decided'
      ? 'This proposal was already decided.'
      : result.decision === 'approved'
        ? `Accepted by ${who} · ${stamp}`
        : `Sent back to the agent by ${who} · ${stamp}`;
    await replaceCardWithText(context, input.replyToId, text);
  } catch (error) {
    if (error instanceof GateCardTokenError || error instanceof AgentTaskChatError) {
      await context.sendActivity(error.message);
      return;
    }
    console.error('[playbookTeamsReplyService] Could not record a proposal decision from Teams:', error);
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

/** Handles one text message. It never rejects, because the bot framework has no caller to tell. */
export async function handleInteractiveTeamsReply(
  context: TurnContext,
  input: { userOid: string; text: string; replyToId?: string },
): Promise<void> {
  const message = input.text.trim();
  if (!message) return;
  try {
    const target = await resolveTeamsReplyTarget(input.userOid, input.replyToId);
    if (target.kind === 'none') return;
    if (target.kind === 'closed') {
      await context.sendActivity('That chat is already closed.');
      return;
    }
    if (target.kind === 'ambiguous') {
      await context.sendActivity(
        `You have ${target.count} agent chats open. Reply to the card for the chat you mean.`,
      );
      return;
    }
    await sendInteractiveTurn({
      runId: target.runId,
      stepRunId: target.stepRunId,
      userId: input.userOid,
      message,
    });
    await context.sendActivity('Sent to the agent. Open the Playbook run in Apex to read its reply.');
  } catch (error) {
    if (error instanceof AgentTaskChatError) {
      await context.sendActivity(error.message);
      return;
    }
    console.error('[playbookTeamsReplyService] Could not send a Teams reply to the agent:', error);
    await context.sendActivity('Apex could not send that message. Try again in the run console.');
  }
}
