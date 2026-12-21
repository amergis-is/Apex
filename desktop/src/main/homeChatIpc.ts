import { dialog, type BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { IPC_CHANNELS } from '../shared/bridge';
import type {
  DesktopHarnessCommandBody,
  DesktopListThreadsQuery,
  DesktopStartChatRequest,
  DesktopStreamPushPayload,
} from '../shared/homeChat';
import type { ChannelConfig } from './channel';
import { isAllowedIpcSender } from './ipc';
import type { LocalHomeChatService } from './services/homeChat/localHomeChatService';

export class HomeChatStreamSubscribers {
  private readonly byThread = new Map<string, Set<WebContents>>();

  subscribe(threadId: string, contents: WebContents): void {
    let set = this.byThread.get(threadId);
    if (!set) {
      set = new Set<WebContents>();
      this.byThread.set(threadId, set);
    }
    set.add(contents);
    contents.once('destroyed', () => {
      this.unsubscribe(threadId, contents);
    });
  }

  unsubscribe(threadId: string, contents: WebContents): void {
    const set = this.byThread.get(threadId);
    if (!set) return;
    set.delete(contents);
    if (set.size === 0) {
      this.byThread.delete(threadId);
    }
  }

  broadcast(threadId: string, frame: Record<string, unknown>): void {
    const set = this.byThread.get(threadId);
    if (!set || set.size === 0) return;
    const payload: DesktopStreamPushPayload = { threadId, frame };
    for (const contents of [...set]) {
      if (contents.isDestroyed()) {
        set.delete(contents);
        continue;
      }
      contents.send(IPC_CHANNELS.homeChatStreamFrame, payload);
    }
  }
}

export function registerHomeChatHandlers(
  ipcMain: Electron.IpcMain,
  homeChat: LocalHomeChatService,
  subscribers: HomeChatStreamSubscribers,
  getMainWindow: () => BrowserWindow | null,
  config: ChannelConfig,
  loadFailedFileUrl: string,
): void {
  const handle = <T>(
    channel: string,
    run: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T> | T,
  ): void => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!isAllowedIpcSender(event.senderFrame?.url, config, loadFailedFileUrl)) {
        throw new Error('IPC sender origin is not allowed');
      }
      return run(event, ...args);
    });
  };

  handle(IPC_CHANNELS.homeChatStartThread, (_event, rawReq) => {
    if (!rawReq || typeof rawReq !== 'object') {
      throw new Error('StartChatRequest is required');
    }
    return homeChat.startThread(rawReq as DesktopStartChatRequest);
  });

  handle(IPC_CHANNELS.homeChatGetThread, (_event, threadId) => {
    if (typeof threadId !== 'string' || !threadId.trim()) {
      throw new Error('threadId is required');
    }
    return homeChat.getThread(threadId);
  });

  handle(IPC_CHANNELS.homeChatListThreads, (_event, query) => {
    const validQuery =
      query && typeof query === 'object' ? (query as DesktopListThreadsQuery) : undefined;
    return homeChat.listThreads(validQuery);
  });

  handle(IPC_CHANNELS.homeChatDeleteThread, (_event, threadId) => {
    if (typeof threadId !== 'string' || !threadId.trim()) {
      throw new Error('threadId is required');
    }
    return homeChat.deleteThread(threadId);
  });

  handle(IPC_CHANNELS.homeChatFlagThread, (_event, payload) => {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid flagThread payload');
    }
    const { threadId, flagged } = payload as { threadId?: unknown; flagged?: unknown };
    if (typeof threadId !== 'string' || !threadId.trim() || typeof flagged !== 'boolean') {
      throw new Error('threadId and boolean flagged are required');
    }
    return homeChat.flagThread(threadId, flagged);
  });

  handle(IPC_CHANNELS.homeChatGetSnapshot, (_event, threadId) => {
    if (typeof threadId !== 'string' || !threadId.trim()) {
      throw new Error('threadId is required');
    }
    return homeChat.getSnapshot(threadId);
  });

  handle(IPC_CHANNELS.homeChatSendCommand, (_event, payload) => {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid sendCommand payload');
    }
    const { threadId, body } = payload as { threadId?: unknown; body?: unknown };
    if (typeof threadId !== 'string' || !threadId.trim() || !body || typeof body !== 'object') {
      throw new Error('threadId and command body are required');
    }
    return homeChat.handleCommand(threadId, body as DesktopHarnessCommandBody);
  });

  handle(IPC_CHANNELS.homeChatSubscribeStream, async (event, threadId) => {
    if (typeof threadId !== 'string' || !threadId.trim()) {
      throw new Error('threadId is required');
    }
    subscribers.subscribe(threadId, event.sender);
    await homeChat.emitInitialStateFrame(threadId);
    return { ok: true };
  });

  handle(IPC_CHANNELS.homeChatUnsubscribeStream, (event, threadId) => {
    if (typeof threadId === 'string' && threadId.trim()) {
      subscribers.unsubscribe(threadId, event.sender);
    }
    return { ok: true };
  });

  handle(IPC_CHANNELS.homeChatGetWorkspace, () => homeChat.getWorkspaceState());

  handle(IPC_CHANNELS.homeChatPickWorkspace, async () => {
    const win = getMainWindow();
    const result = win
      ? await dialog.showOpenDialog(win, {
          title: 'Select local repository or workspace folder',
          properties: ['openDirectory', 'createDirectory'],
        })
      : await dialog.showOpenDialog({
          title: 'Select local repository or workspace folder',
          properties: ['openDirectory', 'createDirectory'],
        });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return homeChat.setWorkspaceDir(result.filePaths[0]);
  });

  handle(IPC_CHANNELS.homeChatGetCursorAuth, () => homeChat.getCursorAuthStatus());
  handle(IPC_CHANNELS.homeChatSignInCursor, () => homeChat.signInCursor());
  handle(IPC_CHANNELS.homeChatListModels, () => homeChat.listModels());
  handle(IPC_CHANNELS.homeChatRestartWorker, () => homeChat.restartWorker());
}
