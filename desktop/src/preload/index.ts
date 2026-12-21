import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { ApexDesktopBridge, DesktopInfo } from '../shared/bridge';
import type { DesktopStreamPushPayload } from '../shared/homeChat';

// Sandboxed preloads cannot require local modules at runtime, so the channel
// names are inlined here. Keep them in sync with IPC_CHANNELS in ../shared/bridge.
const IPC_CHANNELS = {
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

const apexDesktop: ApexDesktopBridge = {
  getInfo: (): Promise<DesktopInfo> => ipcRenderer.invoke(IPC_CHANNELS.getInfo),
  retryLoad: (): Promise<void> => ipcRenderer.invoke(IPC_CHANNELS.retryLoad),
  getOnboardingState: () => ipcRenderer.invoke(IPC_CHANNELS.getOnboardingState),
  signInDemo: () => ipcRenderer.invoke(IPC_CHANNELS.signInDemo),
  listProjects: () => ipcRenderer.invoke(IPC_CHANNELS.listProjects),
  selectProject: (projectId) => ipcRenderer.invoke(IPC_CHANNELS.selectProject, projectId),
  listRepos: () => ipcRenderer.invoke(IPC_CHANNELS.listRepos),
  selectRepos: (repoIds) => ipcRenderer.invoke(IPC_CHANNELS.selectRepos, repoIds),
  resetOnboarding: () => ipcRenderer.invoke(IPC_CHANNELS.resetOnboarding),
  startHomeChatThread: (request) =>
    ipcRenderer.invoke(IPC_CHANNELS.homeChatStartThread, request),
  getHomeChatThread: (threadId) =>
    ipcRenderer.invoke(IPC_CHANNELS.homeChatGetThread, threadId),
  listHomeChatThreads: (query) =>
    ipcRenderer.invoke(IPC_CHANNELS.homeChatListThreads, query),
  deleteHomeChatThread: (threadId) =>
    ipcRenderer.invoke(IPC_CHANNELS.homeChatDeleteThread, threadId),
  flagHomeChatThread: (threadId, flagged) =>
    ipcRenderer.invoke(IPC_CHANNELS.homeChatFlagThread, { threadId, flagged }),
  getHomeChatSnapshot: (threadId) =>
    ipcRenderer.invoke(IPC_CHANNELS.homeChatGetSnapshot, threadId),
  sendHomeChatCommand: (threadId, body) =>
    ipcRenderer.invoke(IPC_CHANNELS.homeChatSendCommand, { threadId, body }),
  subscribeHomeChatStream: (threadId, onFrame) => {
    const listener = (_event: IpcRendererEvent, payload: DesktopStreamPushPayload) => {
      if (payload && payload.threadId === threadId && payload.frame) {
        onFrame(payload.frame);
      }
    };
    ipcRenderer.on(IPC_CHANNELS.homeChatStreamFrame, listener);
    void ipcRenderer.invoke(IPC_CHANNELS.homeChatSubscribeStream, threadId).catch(() => {});
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.homeChatStreamFrame, listener);
      void ipcRenderer.invoke(IPC_CHANNELS.homeChatUnsubscribeStream, threadId).catch(() => {});
    };
  },
  getHomeChatWorkspace: () => ipcRenderer.invoke(IPC_CHANNELS.homeChatGetWorkspace),
  pickHomeChatWorkspace: () => ipcRenderer.invoke(IPC_CHANNELS.homeChatPickWorkspace),
  getHomeChatCursorAuth: () => ipcRenderer.invoke(IPC_CHANNELS.homeChatGetCursorAuth),
  signInHomeChatCursor: () => ipcRenderer.invoke(IPC_CHANNELS.homeChatSignInCursor),
  listHomeChatModels: () => ipcRenderer.invoke(IPC_CHANNELS.homeChatListModels),
  restartHomeChatWorker: () => ipcRenderer.invoke(IPC_CHANNELS.homeChatRestartWorker),
};

contextBridge.exposeInMainWorld('apexDesktop', Object.freeze(apexDesktop));
