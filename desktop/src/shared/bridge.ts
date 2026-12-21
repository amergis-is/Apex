import type {
  DesktopChatThread,
  DesktopChatThreadSummary,
  DesktopCursorAuthStatus,
  DesktopHarnessCommandBody,
  DesktopHarnessReceipt,
  DesktopHarnessSnapshot,
  DesktopListThreadsQuery,
  DesktopModelOption,
  DesktopRestartWorkerResult,
  DesktopStartChatRequest,
  DesktopStreamPushPayload,
  DesktopWorkspaceState,
} from './homeChat';
import type { OnboardingState, OrgProject, OrgRepo } from './onboarding';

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
  listProjects: 'onboarding:listProjects',
  selectProject: 'onboarding:selectProject',
  listRepos: 'onboarding:listRepos',
  selectRepos: 'onboarding:selectRepos',
  resetOnboarding: 'onboarding:reset',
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
  homeChatListModels: 'homeChat:listModels',
  homeChatRestartWorker: 'homeChat:restartWorker',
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
  [IPC_CHANNELS.listProjects]: { request: void; response: OrgProject[] };
  [IPC_CHANNELS.selectProject]: { request: string; response: OnboardingState };
  [IPC_CHANNELS.listRepos]: { request: void; response: OrgRepo[] };
  [IPC_CHANNELS.selectRepos]: { request: string[]; response: OnboardingState };
  [IPC_CHANNELS.resetOnboarding]: { request: void; response: OnboardingState };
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
  [IPC_CHANNELS.homeChatListModels]: {
    request: void;
    response: DesktopModelOption[];
  };
  [IPC_CHANNELS.homeChatRestartWorker]: {
    request: void;
    response: DesktopRestartWorkerResult;
  };
};

export interface ApexDesktopBridge {
  getInfo: () => Promise<DesktopInfo>;
  retryLoad: () => Promise<void>;
  getOnboardingState: () => Promise<OnboardingState>;
  signInDemo: () => Promise<OnboardingState>;
  listProjects: () => Promise<OrgProject[]>;
  selectProject: (projectId: string) => Promise<OnboardingState>;
  listRepos: () => Promise<OrgRepo[]>;
  selectRepos: (repoIds: string[]) => Promise<OnboardingState>;
  resetOnboarding: () => Promise<OnboardingState>;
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
  listHomeChatModels: () => Promise<DesktopModelOption[]>;
  restartHomeChatWorker: () => Promise<DesktopRestartWorkerResult>;
}

export type { DesktopStreamPushPayload };

export const BRIDGE_METHOD_NAMES = [
  'getInfo',
  'retryLoad',
  'getOnboardingState',
  'signInDemo',
  'listProjects',
  'selectProject',
  'listRepos',
  'selectRepos',
  'resetOnboarding',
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
  'listHomeChatModels',
  'restartHomeChatWorker',
] as const;
