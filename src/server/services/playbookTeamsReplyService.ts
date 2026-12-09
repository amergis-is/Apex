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
import { AgentTaskChatError, sendInteractiveTurn } from './playbookSteps/agentTaskChat';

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
    await context.sendActivity('Sent to the agent. Its reply will follow here.');
  } catch (error) {
    if (error instanceof AgentTaskChatError) {
      await context.sendActivity(error.message);
      return;
    }
    console.error('[playbookTeamsReplyService] Could not send a Teams reply to the agent:', error);
    await context.sendActivity('Apex could not send that message. Try again in the run console.');
  }
}
