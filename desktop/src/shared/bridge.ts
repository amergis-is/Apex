import type {
  DesktopChatThread,
  DesktopChatThreadSummary,
  DesktopCursorAuthStatus,
  DesktopHarnessCommandBody,
  DesktopHarnessReceipt,
  DesktopHarnessSnapshot,
  DesktopListThreadsQuery,
  DesktopStartChatRequest,
  DesktopStreamPushPayload,
  DesktopWorkspaceState,
} from './homeChat';
import type {
  CloneProgressEvent,
  OnboardingState,
  OrgTeam,
  WorkspaceUpdateStatus,
} from './onboarding';

export type DesktopChannelName = 'dev' | 'staging' | 'prod';

export interface DesktopInfo {
  channel: DesktopChannelName;
  appVersion: string;
  originHost: string;
}

export const IPC_CHANNELS = {
  getInfo: 'desktop:getInfo',
  retryLoad: 'desktop:retryLoad',
  getOnboardingState: 'onboarding:getState',
  signInDemo: 'onboarding:signInDemo',
  listTeams: 'onboarding:listTeams',
  selectTeam: 'onboarding:selectTeam',
  cloneSelectedRepos: 'onboarding:cloneRepos',
  cancelClone: 'onboarding:cancelClone',
  pickCloneParentDir: 'onboarding:pickParentDir',
  onboardingCloneProgress: 'onboarding:cloneProgress',
  resetOnboarding: 'onboarding:reset',
  startBackgroundClone: 'onboarding:startClone',
  startWorkspaceSetup: 'onboarding:startWorkspaceSetup',
  skipForAdmin: 'onboarding:skipForAdmin',
  getWorkspaceUpdateStatus: 'onboarding:getUpdateStatus',
  updateWorkspaceNow: 'onboarding:updateNow',
  homeChatStartThread: 'homeChat:startThread',
  homeChatGetThread: 'homeChat:getThread',
  homeChatListThreads: 'homeChat:listThreads',
  homeChatDeleteThread: 'homeChat:deleteThread',
  homeChatFlagThread: 'homeChat:flagThread',
  homeChatGetSnapshot: 'homeChat:getSnapshot',
  homeChatSendCommand: 'homeChat:sendCommand',
  homeChatSubscribeStream: 'homeChat:subscribeStream',
  homeChatUnsubscribeStream: 'homeChat:unsubscribeStream',
  homeChatStreamFrame: 'homeChat:streamFrame',
  homeChatGetWorkspace: 'homeChat:getWorkspace',
  homeChatPickWorkspace: 'homeChat:pickWorkspace',
  homeChatGetCursorAuth: 'homeChat:getCursorAuth',
  homeChatSignInCursor: 'homeChat:signInCursor',
} as const;

export type IpcChannelMap = {
  [IPC_CHANNELS.getInfo]: {
    request: void;
    response: DesktopInfo;
  };
  [IPC_CHANNELS.retryLoad]: {
    request: void;
    response: void;
  };
  [IPC_CHANNELS.getOnboardingState]: { request: void; response: OnboardingState };
  [IPC_CHANNELS.signInDemo]: { request: void; response: OnboardingState };
  [IPC_CHANNELS.listTeams]: { request: void; response: OrgTeam[] };
  [IPC_CHANNELS.selectTeam]: { request: string; response: OnboardingState };
  [IPC_CHANNELS.cloneSelectedRepos]: { request: void; response: OnboardingState };
  [IPC_CHANNELS.cancelClone]: { request: void; response: OnboardingState };
  [IPC_CHANNELS.pickCloneParentDir]: { request: void; response: string | null };
  [IPC_CHANNELS.resetOnboarding]: { request: void; response: OnboardingState };
  [IPC_CHANNELS.startBackgroundClone]: { request: void; response: OnboardingState };
  [IPC_CHANNELS.startWorkspaceSetup]: { request: void; response: OnboardingState };
  [IPC_CHANNELS.skipForAdmin]: { request: void; response: OnboardingState };
  [IPC_CHANNELS.getWorkspaceUpdateStatus]: { request: void; response: WorkspaceUpdateStatus };
  [IPC_CHANNELS.updateWorkspaceNow]: { request: void; response: WorkspaceUpdateStatus };
  [IPC_CHANNELS.homeChatStartThread]: {
    request: DesktopStartChatRequest;
    response: { threadId: string; thread: DesktopChatThread };
  };
  [IPC_CHANNELS.homeChatGetThread]: {
    request: string;
    response: DesktopChatThread | null;
  };
  [IPC_CHANNELS.homeChatListThreads]: {
    request: DesktopListThreadsQuery | undefined;
    response: DesktopChatThreadSummary[];
  };
  [IPC_CHANNELS.homeChatDeleteThread]: {
    request: string;
    response: { ok: boolean };
  };
  [IPC_CHANNELS.homeChatFlagThread]: {
    request: { threadId: string; flagged: boolean };
    response: { flagged: boolean; flaggedAt: string | null };
  };
  [IPC_CHANNELS.homeChatGetSnapshot]: {
    request: string;
    response: DesktopHarnessSnapshot | null;
  };
  [IPC_CHANNELS.homeChatSendCommand]: {
    request: { threadId: string; body: DesktopHarnessCommandBody };
    response: DesktopHarnessReceipt;
  };
  [IPC_CHANNELS.homeChatSubscribeStream]: {
    request: string;
    response: { ok: boolean };
  };
  [IPC_CHANNELS.homeChatUnsubscribeStream]: {
    request: string;
    response: { ok: boolean };
  };
  [IPC_CHANNELS.homeChatGetWorkspace]: {
    request: void;
    response: DesktopWorkspaceState;
  };
  [IPC_CHANNELS.homeChatPickWorkspace]: {
    request: void;
    response: DesktopWorkspaceState | null;
  };
  [IPC_CHANNELS.homeChatGetCursorAuth]: {
    request: void;
    response: DesktopCursorAuthStatus;
  };
  [IPC_CHANNELS.homeChatSignInCursor]: {
    request: void;
    response: DesktopCursorAuthStatus;
  };
};

export interface ApexDesktopBridge {
  getInfo: () => Promise<DesktopInfo>;
  retryLoad: () => Promise<void>;
  getOnboardingState: () => Promise<OnboardingState>;
  signInDemo: () => Promise<OnboardingState>;
  listTeams: () => Promise<OrgTeam[]>;
  selectTeam: (teamId: string) => Promise<OnboardingState>;
  cloneSelectedRepos: () => Promise<OnboardingState>;
  cancelClone: () => Promise<OnboardingState>;
  pickCloneParentDir: () => Promise<string | null>;
  subscribeCloneProgress: (onEvent: (event: CloneProgressEvent) => void) => () => void;
  resetOnboarding: () => Promise<OnboardingState>;
  startBackgroundClone: () => Promise<OnboardingState>;
  startWorkspaceSetup: () => Promise<OnboardingState>;
  skipForAdmin: () => Promise<OnboardingState>;
  getWorkspaceUpdateStatus: () => Promise<WorkspaceUpdateStatus>;
  /** Starts an update in the background and returns the status right away. */
  updateWorkspaceNow: () => Promise<WorkspaceUpdateStatus>;
  startHomeChatThread: (
    request: DesktopStartChatRequest,
  ) => Promise<{ threadId: string; thread: DesktopChatThread }>;
  getHomeChatThread: (threadId: string) => Promise<DesktopChatThread | null>;
  listHomeChatThreads: (
    query?: DesktopListThreadsQuery,
  ) => Promise<DesktopChatThreadSummary[]>;
  deleteHomeChatThread: (threadId: string) => Promise<{ ok: boolean }>;
  flagHomeChatThread: (
    threadId: string,
    flagged: boolean,
  ) => Promise<{ flagged: boolean; flaggedAt: string | null }>;
  getHomeChatSnapshot: (threadId: string) => Promise<DesktopHarnessSnapshot | null>;
  sendHomeChatCommand: (
    threadId: string,
    body: DesktopHarnessCommandBody,
  ) => Promise<DesktopHarnessReceipt>;
  subscribeHomeChatStream: (
    threadId: string,
    onFrame: (frame: Record<string, unknown>) => void,
  ) => () => void;
  getHomeChatWorkspace: () => Promise<DesktopWorkspaceState>;
  pickHomeChatWorkspace: () => Promise<DesktopWorkspaceState | null>;
  getHomeChatCursorAuth: () => Promise<DesktopCursorAuthStatus>;
  signInHomeChatCursor: () => Promise<DesktopCursorAuthStatus>;
}

export type { CloneProgressEvent, DesktopStreamPushPayload };

export const BRIDGE_METHOD_NAMES = [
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
] as const;
