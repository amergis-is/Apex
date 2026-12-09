/**
 * Part 4 item #4, Teams thread replies: which interactive step a plain text message reaches.
 * The database and the agent turn service are mocked. The tests check the routing rules and the
 * reply that goes back to the person.
 */
const mockSelect = jest.fn();
const mockSendInteractiveTurn = jest.fn();

jest.mock('drizzle-orm', () => ({
  eq: (left: unknown, right: unknown) => ({ eq: [left, right] }),
}));
jest.mock('../db/drizzle', () => ({
  db: {
    select: (...args: unknown[]) => mockSelect(...args),
  },
}));
jest.mock('../db/schema', () => ({
  playbookStepRuns: { id: 'playbookStepRuns.id', status: 'playbookStepRuns.status' },
  playbookTeamsThreads: {
    teamsActivityId: 'playbookTeamsThreads.teamsActivityId',
    runId: 'playbookTeamsThreads.runId',
    stepRunId: 'playbookTeamsThreads.stepRunId',
    userOid: 'playbookTeamsThreads.userOid',
  },
}));
jest.mock('../services/playbookSteps/agentTaskChat', () => {
  class AgentTaskChatError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'AgentTaskChatError';
    }
  }
  return {
    AgentTaskChatError,
    sendInteractiveTurn: (...args: unknown[]) => mockSendInteractiveTurn(...args),
  };
});

import type { TurnContext } from 'botbuilder';
import { AgentTaskChatError } from '../services/playbookSteps/agentTaskChat';
import { handleInteractiveTeamsReply } from '../services/playbookTeamsReplyService';

const USER = 'assignee-1';

interface ThreadRow {
  teamsActivityId: string;
  runId: string;
  stepRunId: string;
  status: string;
}

function row(activity: string, step: string, status = 'suspended'): ThreadRow {
  return { teamsActivityId: activity, runId: `run-${step}`, stepRunId: step, status };
}

/** The routing query resolves to `rows` when it is awaited after `where`. */
function givenThreadRows(rows: ThreadRow[]) {
  const chain: Record<string, unknown> = {};
  chain.from = () => chain;
  chain.innerJoin = () => chain;
  chain.where = () => Promise.resolve(rows);
  mockSelect.mockReturnValue(chain);
}

function context() {
  return { sendActivity: jest.fn().mockResolvedValue(undefined) };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockSendInteractiveTurn.mockResolvedValue(undefined);
});

describe('handleInteractiveTeamsReply', () => {
  it('sends a reply to the card it answers, even when another chat is open', async () => {
    givenThreadRows([row('act-a', 'step-a'), row('act-b', 'step-b')]);
    const ctx = context();

    await handleInteractiveTeamsReply(ctx as unknown as TurnContext, {
      userOid: USER,
      text: '  Use the 2026 numbers  ',
      replyToId: 'act-b',
    });

    expect(mockSendInteractiveTurn).toHaveBeenCalledWith({
      runId: 'run-step-b',
      stepRunId: 'step-b',
      userId: USER,
      message: 'Use the 2026 numbers',
    });
    expect(ctx.sendActivity).toHaveBeenCalledWith('Sent to the agent. Its reply will follow here.');
  });

  it('sends an unthreaded message to the only open chat', async () => {
    givenThreadRows([row('act-a', 'step-a'), row('act-old', 'step-old', 'completed')]);
    const ctx = context();

    await handleInteractiveTeamsReply(ctx as unknown as TurnContext, { userOid: USER, text: 'Looks good' });

    expect(mockSendInteractiveTurn).toHaveBeenCalledWith(expect.objectContaining({ stepRunId: 'step-a' }));
  });

  it('asks which chat is meant when several are open and no card is named', async () => {
    givenThreadRows([row('act-a', 'step-a'), row('act-b', 'step-b')]);
    const ctx = context();

    await handleInteractiveTeamsReply(ctx as unknown as TurnContext, { userOid: USER, text: 'Which one?' });

    expect(mockSendInteractiveTurn).not.toHaveBeenCalled();
    expect(ctx.sendActivity).toHaveBeenCalledWith(
      'You have 2 agent chats open. Reply to the card for the chat you mean.',
    );
  });

  it('does not route a reply to a closed card into a different open chat', async () => {
    givenThreadRows([row('act-a', 'step-a'), row('act-old', 'step-old', 'completed')]);
    const ctx = context();

    await handleInteractiveTeamsReply(ctx as unknown as TurnContext, {
      userOid: USER,
      text: 'Still there?',
      replyToId: 'act-old',
    });

    expect(mockSendInteractiveTurn).not.toHaveBeenCalled();
    expect(ctx.sendActivity).toHaveBeenCalledWith('That chat is already closed.');
  });

  it('stays silent when the person has no open chat, so ordinary messages get no reply', async () => {
    givenThreadRows([]);
    const ctx = context();

    await handleInteractiveTeamsReply(ctx as unknown as TurnContext, { userOid: USER, text: 'hello' });

    expect(mockSendInteractiveTurn).not.toHaveBeenCalled();
    expect(ctx.sendActivity).not.toHaveBeenCalled();
  });

  it('ignores blank text', async () => {
    const ctx = context();

    await handleInteractiveTeamsReply(ctx as unknown as TurnContext, { userOid: USER, text: '   ' });

    expect(mockSelect).not.toHaveBeenCalled();
    expect(ctx.sendActivity).not.toHaveBeenCalled();
  });

  it('tells the person why a turn was refused', async () => {
    givenThreadRows([row('act-a', 'step-a')]);
    mockSendInteractiveTurn.mockRejectedValue(new AgentTaskChatError('A turn is already running.'));
    const ctx = context();

    await handleInteractiveTeamsReply(ctx as unknown as TurnContext, { userOid: USER, text: 'again' });

    expect(ctx.sendActivity).toHaveBeenCalledWith('A turn is already running.');
  });

  it('sends a generic reply for an unexpected error and does not reject', async () => {
    givenThreadRows([row('act-a', 'step-a')]);
    mockSendInteractiveTurn.mockRejectedValue(new Error('database down'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const ctx = context();

    await expect(
      handleInteractiveTeamsReply(ctx as unknown as TurnContext, { userOid: USER, text: 'hi' }),
    ).resolves.toBeUndefined();

    expect(ctx.sendActivity).toHaveBeenCalledWith('Apex could not send that message. Try again in the run console.');
    errorSpy.mockRestore();
  });
});
