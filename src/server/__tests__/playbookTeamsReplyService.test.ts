/**
 * Part 4 item #4, Teams thread replies: which interactive step a plain text message reaches.
 * The database and the agent turn service are mocked. The tests check the routing rules and the
 * reply that goes back to the person.
 */
const mockSelect = jest.fn();
const mockSendInteractiveTurn = jest.fn();
const mockDecideInteractiveProposal = jest.fn();
const mockAdvanceRun = jest.fn();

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
    decideInteractiveProposal: (...args: unknown[]) => mockDecideInteractiveProposal(...args),
  };
});
jest.mock('../services/playbookAdvanceService', () => ({
  advanceRun: (...args: unknown[]) => mockAdvanceRun(...args),
}));

import type { TurnContext } from 'botbuilder';
import { AgentTaskChatError } from '../services/playbookSteps/agentTaskChat';
import { buildGateCardTokens, buildProposalCardTokens } from '../services/playbookGateCardToken';
import { handleInteractiveTeamsReply, handleProposalCardSubmit } from '../services/playbookTeamsReplyService';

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
  mockDecideInteractiveProposal.mockResolvedValue({ outcome: 'recorded', stepId: 'review' });
  mockAdvanceRun.mockResolvedValue({ kind: 'advanced' });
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
    expect(ctx.sendActivity).toHaveBeenCalledWith('Sent to the agent. Open the Playbook run in Apex to read its reply.');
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

describe('handleProposalCardSubmit', () => {
  const SECRET = 'reply-service-secret-0123456789';
  const ORIGINAL_SECRET = process.env.PLAYBOOK_CARD_SIGNING_SECRET;
  const scope = { project: 'Apex', runId: 'run-1', stepRunId: 'step-1' };

  beforeAll(() => {
    process.env.PLAYBOOK_CARD_SIGNING_SECRET = SECRET;
  });
  afterAll(() => {
    if (ORIGINAL_SECRET === undefined) delete process.env.PLAYBOOK_CARD_SIGNING_SECRET;
    else process.env.PLAYBOOK_CARD_SIGNING_SECRET = ORIGINAL_SECRET;
  });

  function proposalContext() {
    return {
      sendActivity: jest.fn().mockResolvedValue(undefined),
      updateActivity: jest.fn().mockResolvedValue(undefined),
    };
  }

  it('accepts the proposal, advances the run, and replaces the card with the outcome', async () => {
    const ctx = proposalContext();

    await handleProposalCardSubmit(ctx as unknown as TurnContext, {
      userId: USER,
      value: { verb: 'playbook_proposal_decide', token: buildProposalCardTokens(scope)!.approved },
      replyToId: 'card-1',
      displayName: 'Dana',
    });

    expect(mockDecideInteractiveProposal).toHaveBeenCalledWith({
      runId: 'run-1',
      stepRunId: 'step-1',
      userId: USER,
      decision: 'approved',
    });
    expect(mockAdvanceRun).toHaveBeenCalledWith('run-1', 'review');
    expect(ctx.updateActivity).toHaveBeenCalledWith(expect.objectContaining({
      id: 'card-1',
      text: expect.stringContaining('Accepted by Dana'),
      attachments: [],
    }));
  });

  it('sends the proposal back with the trimmed feedback and does not advance the run', async () => {
    const ctx = proposalContext();

    await handleProposalCardSubmit(ctx as unknown as TurnContext, {
      userId: USER,
      value: {
        verb: 'playbook_proposal_decide',
        token: buildProposalCardTokens(scope)!.rejected,
        feedback: '  Shorter, please ',
      },
      replyToId: 'card-1',
      displayName: 'Dana',
    });

    expect(mockDecideInteractiveProposal).toHaveBeenCalledWith({
      runId: 'run-1',
      stepRunId: 'step-1',
      userId: USER,
      decision: 'rejected',
      feedback: 'Shorter, please',
    });
    expect(mockAdvanceRun).not.toHaveBeenCalled();
    expect(ctx.updateActivity).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining('Sent back to the agent by Dana'),
    }));
  });

  it('tells the person why a send back was refused, and keeps the card', async () => {
    mockDecideInteractiveProposal.mockRejectedValue(
      new AgentTaskChatError('Say what to change before rejecting the proposal.'),
    );
    const ctx = proposalContext();

    await handleProposalCardSubmit(ctx as unknown as TurnContext, {
      userId: USER,
      value: { verb: 'playbook_proposal_decide', token: buildProposalCardTokens(scope)!.rejected },
      replyToId: 'card-1',
    });

    expect(ctx.sendActivity).toHaveBeenCalledWith('Say what to change before rejecting the proposal.');
    expect(ctx.updateActivity).not.toHaveBeenCalled();
  });

  it('refuses an approval gate token and records nothing', async () => {
    const ctx = proposalContext();

    await handleProposalCardSubmit(ctx as unknown as TurnContext, {
      userId: USER,
      value: { verb: 'playbook_proposal_decide', token: buildGateCardTokens(scope)!.approved },
    });

    expect(mockDecideInteractiveProposal).not.toHaveBeenCalled();
    expect(ctx.sendActivity).toHaveBeenCalledWith('This button is not valid.');
  });

  it('says so when the proposal was already decided, without advancing again', async () => {
    mockDecideInteractiveProposal.mockResolvedValue({ outcome: 'already-decided' });
    const ctx = proposalContext();

    await handleProposalCardSubmit(ctx as unknown as TurnContext, {
      userId: USER,
      value: { verb: 'playbook_proposal_decide', token: buildProposalCardTokens(scope)!.approved },
      replyToId: 'card-1',
    });

    expect(mockAdvanceRun).not.toHaveBeenCalled();
    expect(ctx.updateActivity).toHaveBeenCalledWith(expect.objectContaining({
      text: 'This proposal was already decided.',
    }));
  });

  it('asks for the run console when the Teams account is not linked', async () => {
    const ctx = proposalContext();

    await handleProposalCardSubmit(ctx as unknown as TurnContext, {
      userId: null,
      value: { verb: 'playbook_proposal_decide', token: buildProposalCardTokens(scope)!.approved },
    });

    expect(mockDecideInteractiveProposal).not.toHaveBeenCalled();
    expect(ctx.sendActivity).toHaveBeenCalledWith(
      'Apex could not identify your Teams account. Use the run console instead.',
    );
  });
});
