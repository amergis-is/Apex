/**
 * Part 4 item #4: the Approve and Reject card sent to an approver in Teams.
 *
 * The bot framework and the database are mocked. The card is read from the attachment the bot
 * would send.
 */
const mockFindFirst = jest.fn();
const mockGetAppSetting = jest.fn();
const mockContinueConversation = jest.fn();
const mockSendActivity = jest.fn();

jest.mock('botbuilder', () => ({
  CloudAdapter: jest.fn().mockImplementation(() => ({
    continueConversationAsync: (...args: unknown[]) => mockContinueConversation(...args),
  })),
  ConfigurationBotFrameworkAuthentication: jest.fn(),
  ConfigurationServiceClientCredentialFactory: jest.fn(),
  TurnContext: class {},
}));
jest.mock('../db/drizzle', () => ({
  db: {
    query: {
      teamsConversationReferences: {
        findFirst: (...args: unknown[]) => mockFindFirst(...args),
      },
    },
  },
}));
jest.mock('../services/appSettingsService', () => ({
  getAppSetting: (...args: unknown[]) => mockGetAppSetting(...args),
}));

import type { AppNotification } from '../../shared/types/notification';
import { sendTeamsNotification } from '../services/teamsBotService';

const TOKENS = { approved: 'approve-token.sig', rejected: 'reject-token.sig' };

const NOTICE = {
  id: 'n-1',
  userId: 'approver-1',
  type: 'playbook-action',
  title: 'Approval needed: Release',
  body: 'Ship the fix?',
  link: '/playbooks/runs/run-1',
  read: false,
  createdAt: '2026-12-09T10:00:00.000Z',
} as unknown as AppNotification;

/** Sends one card and returns the attachment content the bot would post. */
async function sentCard(options?: { gateTokens?: typeof TOKENS; summary?: string }): Promise<{ body: unknown[]; actions: unknown[] }> {
  mockContinueConversation.mockImplementation(
    async (_appId: string, _ref: unknown, callback: (ctx: { sendActivity: jest.Mock }) => Promise<void>) => {
      await callback({ sendActivity: mockSendActivity });
    },
  );
  await sendTeamsNotification('approver-1', NOTICE, options);
  const activity = mockSendActivity.mock.calls[0][0] as { attachments: Array<{ content: { body: unknown[]; actions?: unknown[] } }> };
  const content = activity.attachments[0].content;
  return { body: content.body, actions: content.actions ?? [] };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFindFirst.mockResolvedValue({ conversationReference: { conversation: { id: 'c-1' } } });
  mockGetAppSetting.mockResolvedValue(null);
  mockContinueConversation.mockResolvedValue(undefined);
});

describe('approval card', () => {
  it('has Approve and Reject buttons that carry their own signed token', async () => {
    const { actions } = await sentCard({ gateTokens: TOKENS });

    const submits = actions.filter((action) => (action as { type: string }).type === 'Action.Submit');
    expect(submits).toEqual([
      expect.objectContaining({
        title: 'Approve',
        data: { verb: 'playbook_gate_decide', token: TOKENS.approved, decision: 'approved' },
      }),
      expect.objectContaining({
        title: 'Reject',
        data: { verb: 'playbook_gate_decide', token: TOKENS.rejected, decision: 'rejected' },
      }),
    ]);
  });

  it('asks for an optional note with the buttons', async () => {
    const { body } = await sentCard({ gateTokens: TOKENS });

    expect(body).toContainEqual(expect.objectContaining({ type: 'Input.Text', id: 'decisionNote' }));
  });

  it('keeps the View link next to the buttons', async () => {
    const { actions } = await sentCard({ gateTokens: TOKENS });

    expect(actions).toContainEqual(expect.objectContaining({ type: 'Action.OpenUrl', title: 'View' }));
  });

  it('shows the upstream summary under the body when one is given', async () => {
    const { body } = await sentCard({ gateTokens: TOKENS, summary: 'Risk level: high' });

    expect(body).toContainEqual(expect.objectContaining({ type: 'TextBlock', text: 'Summary' }));
    expect(body).toContainEqual(expect.objectContaining({ type: 'TextBlock', text: 'Risk level: high' }));
  });

  it('leaves out the summary block when no summary is given', async () => {
    const { body } = await sentCard({ gateTokens: TOKENS });

    expect(body.some((element) => (element as { text?: string }).text === 'Summary')).toBe(false);
  });

  it('sends a plain notice with no buttons and no note field when there are no tokens', async () => {
    const { body, actions } = await sentCard();

    expect(actions.some((action) => (action as { type: string }).type === 'Action.Submit')).toBe(false);
    expect(body.some((element) => (element as { type: string }).type === 'Input.Text')).toBe(false);
  });
});
