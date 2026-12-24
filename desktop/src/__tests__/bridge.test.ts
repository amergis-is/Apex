import { CHANNEL_CONFIGS } from '../main/channel';
import { isAllowedIpcSender } from '../main/ipc';
import { BRIDGE_METHOD_NAMES, IPC_CHANNELS } from '../shared/bridge';

describe('bridge and IPC sender validation (VT-08)', () => {
  const prod = CHANNEL_CONFIGS.prod;
  const loadFailedFileUrl = 'file:///C:/app/static/load-failed.html';

  it('declares only the allow-listed bridge methods and channels', () => {
    expect(BRIDGE_METHOD_NAMES).toEqual([
      'getInfo',
      'retryLoad',
      'getOnboardingState',
      'signInDemo',
      'listTeams',
      'selectTeam',
      'cloneSelectedRepos',
      'cancelClone',
      'pickCloneParentDir',
      'subscribeCloneProgress',
      'resetOnboarding',
      'startBackgroundClone',
      'startWorkspaceSetup',
      'skipForAdmin',
      'getWorkspaceUpdateStatus',
      'updateWorkspaceNow',
      'startHomeChatThread',
      'getHomeChatThread',
      'listHomeChatThreads',
      'deleteHomeChatThread',
      'flagHomeChatThread',
      'getHomeChatSnapshot',
      'sendHomeChatCommand',
      'subscribeHomeChatStream',
      'getHomeChatWorkspace',
      'pickHomeChatWorkspace',
      'getHomeChatCursorAuth',
      'signInHomeChatCursor',
    ]);
    expect(Object.values(IPC_CHANNELS)).toEqual([
      'desktop:getInfo',
      'desktop:retryLoad',
      'onboarding:getState',
      'onboarding:signInDemo',
      'onboarding:listTeams',
      'onboarding:selectTeam',
      'onboarding:cloneRepos',
      'onboarding:cancelClone',
      'onboarding:pickParentDir',
      'onboarding:cloneProgress',
      'onboarding:reset',
      'onboarding:startClone',
      'onboarding:startWorkspaceSetup',
      'onboarding:skipForAdmin',
      'onboarding:getUpdateStatus',
      'onboarding:updateNow',
      'homeChat:startThread',
      'homeChat:getThread',
      'homeChat:listThreads',
      'homeChat:deleteThread',
      'homeChat:flagThread',
      'homeChat:getSnapshot',
      'homeChat:sendCommand',
      'homeChat:subscribeStream',
      'homeChat:unsubscribeStream',
      'homeChat:streamFrame',
      'homeChat:getWorkspace',
      'homeChat:pickWorkspace',
      'homeChat:getCursorAuth',
      'homeChat:signInCursor',
    ]);
  });

  it('allows IPC from the baked origin and packaged load-failed.html only', () => {
    expect(isAllowedIpcSender('https://apex.amergis.com/home', prod, loadFailedFileUrl)).toBe(true);
    expect(isAllowedIpcSender(loadFailedFileUrl, prod, loadFailedFileUrl)).toBe(true);
  });

  it('rejects IPC from foreign origins, Entra hosts, and other file URLs', () => {
    expect(isAllowedIpcSender('https://foreign.test/', prod, loadFailedFileUrl)).toBe(false);
    expect(isAllowedIpcSender('https://login.microsoftonline.com/', prod, loadFailedFileUrl)).toBe(false);
    expect(isAllowedIpcSender('file:///C:/other.html', prod, loadFailedFileUrl)).toBe(false);
    expect(isAllowedIpcSender(undefined, prod, loadFailedFileUrl)).toBe(false);
  });
});
