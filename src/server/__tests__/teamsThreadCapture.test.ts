/**
 * Part 4 item #4, Teams threads: the bot records the id of the message it sent, and can send a
 * plain text reply. The bot framework, database, and settings are mocked.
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
import { sendTeamsNotification, sendTeamsProposal, sendTeamsText } from '../services/teamsBotService';

const NOTICE = {
  id: 'n-1',
  userId: 'assignee-1',
  type: 'user-action',
  title: 'Chat needed: Draft the brief',
  body: null,
  link: '/playbooks/runs/run-1',
  read: false,
  createdAt: '2026-12-09T10:00:00.000Z',
} as unknown as AppNotification;

beforeEach(() => {
  jest.clearAllMocks();
  mockFindFirst.mockResolvedValue({ conversationReference: { conversation: { id: 'conv-1' } } });
  mockGetAppSetting.mockResolvedValue(null);
  mockSendActivity.mockResolvedValue({ id: 'act-1' });
  mockContinueConversation.mockImplementation(
    async (_appId: string, _ref: unknown, callback: (ctx: { sendActivity: jest.Mock }) => Promise<void>) => {
      await callback({ sendActivity: mockSendActivity });
    },
  );
});

describe('sendTeamsNotification onSent', () => {
  it('reports the sent activity id and its conversation', async () => {
    const onSent = jest.fn().mockResolvedValue(undefined);

    await expect(sendTeamsNotification('assignee-1', NOTICE, { onSent })).resolves.toBe('sent');

    expect(onSent).toHaveBeenCalledWith({ activityId: 'act-1', conversationId: 'conv-1' });
  });

  it('still reports sent when the onSent handler fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const onSent = jest.fn().mockRejectedValue(new Error('insert failed'));

    await expect(sendTeamsNotification('assignee-1', NOTICE, { onSent })).resolves.toBe('sent');

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('does not call onSent when the send returns no activity id', async () => {
    mockSendActivity.mockResolvedValue(undefined);
    const onSent = jest.fn();

    await sendTeamsNotification('assignee-1', NOTICE, { onSent });

    expect(onSent).not.toHaveBeenCalled();
  });
});

describe('sendTeamsText', () => {
  it('sends the text to the user chat', async () => {
    await expect(sendTeamsText('assignee-1', 'The agent replied.')).resolves.toBe('sent');

    expect(mockSendActivity).toHaveBeenCalledWith('The agent replied.');
  });

  it('reports not_installed when the user has no bot conversation', async () => {
    mockFindFirst.mockResolvedValue(undefined);

    await expect(sendTeamsText('assignee-1', 'hi')).resolves.toBe('not_installed');
    expect(mockContinueConversation).not.toHaveBeenCalled();
  });

  it('reports type_disabled when the user turned off user-action in Teams', async () => {
    mockGetAppSetting.mockResolvedValue(JSON.stringify(['system', 'background']));

    await expect(sendTeamsText('assignee-1', 'hi')).resolves.toBe('type_disabled');
    expect(mockContinueConversation).not.toHaveBeenCalled();
  });

  it('reports failed and does not reject when the send throws', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockContinueConversation.mockRejectedValue(new Error('network down'));

    await expect(sendTeamsText('assignee-1', 'hi')).resolves.toBe('failed');

    errorSpy.mockRestore();
  });
});

describe('sendTeamsProposal', () => {
  it('sends a card with Accept and Send back, each carrying its own token', async () => {
    const tokens = { approved: 'accept.sig', rejected: 'send-back.sig' };

    await expect(
      sendTeamsProposal('assignee-1', { text: 'Draft ready', tokens }),
    ).resolves.toBe('sent');

    const activity = mockSendActivity.mock.calls[0][0] as {
      attachments: Array<{ content: { body: unknown[]; actions: unknown[] } }>;
    };
    const card = activity.attachments[0].content;
    expect(card.actions).toEqual([
      expect.objectContaining({
        title: 'Accept & continue',
        data: { verb: 'playbook_proposal_decide', token: 'accept.sig', decision: 'approved' },
      }),
      expect.objectContaining({
        title: 'Send back',
        data: { verb: 'playbook_proposal_decide', token: 'send-back.sig', decision: 'rejected' },
      }),
    ]);
    expect(card.body).toContainEqual(expect.objectContaining({ type: 'Input.Text', id: 'feedback' }));
  });

  it('follows the user-action Teams setting', async () => {
    mockGetAppSetting.mockResolvedValue(JSON.stringify(['system']));

    await expect(
      sendTeamsProposal('assignee-1', { text: 'Draft ready', tokens: { approved: 'a.b', rejected: 'c.d' } }),
    ).resolves.toBe('type_disabled');
    expect(mockContinueConversation).not.toHaveBeenCalled();
  });
});
