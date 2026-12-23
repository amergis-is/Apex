/**
 * `sendTeamsNotification` reports what happened to one direct message. The bot framework, the
 * database, and app settings are mocked. Each test sets the row, the type list, and the send result.
 */
const mockFindFirst = jest.fn();
const mockGetAppSetting = jest.fn();
const mockContinueConversation = jest.fn();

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

import type { AppNotification, NotificationType } from '../../shared/types/notification';
import { sendTeamsNotification } from '../services/teamsBotService';

function notification(type: NotificationType): AppNotification {
  return {
    id: 'n-1',
    userId: 'user-1',
    type,
    title: 'Approval needed',
    body: null,
    link: null,
    read: false,
    createdAt: '2026-12-09T10:00:00.000Z',
  } as unknown as AppNotification;
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockFindFirst.mockResolvedValue({ conversationReference: { conversation: { id: 'c-1' } } });
  mockGetAppSetting.mockResolvedValue(null);
  mockContinueConversation.mockResolvedValue(undefined);
});

describe('sendTeamsNotification outcome', () => {
  it('reports not_installed when the recipient has no bot conversation', async () => {
    mockFindFirst.mockResolvedValue(undefined);

    await expect(sendTeamsNotification('oid-1', notification('background'))).resolves.toBe('not_installed');
    expect(mockContinueConversation).not.toHaveBeenCalled();
  });

  it('reports type_disabled when the admin did not enable Teams for the type', async () => {
    mockGetAppSetting.mockResolvedValue(JSON.stringify(['system']));

    await expect(sendTeamsNotification('oid-1', notification('background'))).resolves.toBe('type_disabled');
    expect(mockContinueConversation).not.toHaveBeenCalled();
  });

  it('reports sent when the message goes out', async () => {
    await expect(sendTeamsNotification('oid-1', notification('background'))).resolves.toBe('sent');
    expect(mockContinueConversation).toHaveBeenCalledTimes(1);
  });

  it('reports failed when the bot framework rejects the send, without throwing', async () => {
    mockContinueConversation.mockRejectedValue(new Error('503 from channel service'));

    await expect(sendTeamsNotification('oid-1', notification('background'))).resolves.toBe('failed');
  });
});

describe('sendTeamsNotification governing type', () => {
  it('checks a playbook action notice against the user-action setting', async () => {
    mockGetAppSetting.mockResolvedValue(JSON.stringify(['user-action']));

    await expect(sendTeamsNotification('oid-1', notification('playbook-action'))).resolves.toBe('sent');
  });

  it('turns a playbook action notice off when user-action is not enabled', async () => {
    mockGetAppSetting.mockResolvedValue(JSON.stringify(['background']));

    await expect(sendTeamsNotification('oid-1', notification('playbook-action'))).resolves.toBe('type_disabled');
  });

  it('checks a playbook run update against user-action too, so both Playbook types share one Teams switch', async () => {
    mockGetAppSetting.mockResolvedValue(JSON.stringify(['user-action']));

    await expect(sendTeamsNotification('oid-1', notification('playbook-update'))).resolves.toBe('sent');
  });
});
