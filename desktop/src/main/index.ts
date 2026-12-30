import path from 'node:path';
import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import { IPC_CHANNELS } from '../shared/bridge';
import { getChannelConfig } from './channel';
import { HomeChatStreamSubscribers, registerHomeChatHandlers } from './homeChatIpc';
import { registerIpcHandlers } from './ipc';
import { registerOnboardingHandlers } from './onboardingIpc';
import { APEX_PROTOCOL_SCHEME, hasApexProtocolArg } from './protocol';
import { createDesktopServices, type DesktopServices } from './services';
import { createMainWindow, focusMainWindow, getLoadFailedFileUrl } from './window';

const config = getChannelConfig();
const loadFailedFileUrl = getLoadFailedFileUrl();

let mainWindow: BrowserWindow | null = null;
let desktopServices: DesktopServices | null = null;

function registerProtocolForDev(): void {
  if (app.isPackaged) return;
  if (process.defaultApp && process.argv.length >= 2) {
    app.setAsDefaultProtocolClient(APEX_PROTOCOL_SCHEME, process.execPath, [
      path.resolve(process.argv[1]),
    ]);
  } else {
    app.setAsDefaultProtocolClient(APEX_PROTOCOL_SCHEME);
  }
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, commandLine) => {
    const triggeredByProtocol = hasApexProtocolArg(commandLine);
    console.log(
      `[apex-desktop] channel=${config.channel} event=second-instance result=${triggeredByProtocol ? 'apex-link' : 'focus'}`
    );
    if (mainWindow) {
      focusMainWindow(mainWindow, config, loadFailedFileUrl);
    }
  });

  void app.whenReady().then(() => {
    registerProtocolForDev();

    registerIpcHandlers(ipcMain, config, app.getVersion(), loadFailedFileUrl, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        void mainWindow.loadURL(config.origin);
      }
    });

    const streamSubscribers = new HomeChatStreamSubscribers();

    desktopServices = createDesktopServices({
      userDataDir: app.getPath('userData'),
      appVersion: app.getVersion(),
      env: process.env,
      apexOrigin: config.origin,
      // Session cookies of the signed-in web user in this window's partition.
      getCookieHeader: async () => {
        const cookies = await session
          .fromPartition(config.partition)
          .cookies.get({ url: config.origin });
        return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
      },
      broadcastHomeChatFrame: (threadId, frame) => {
        streamSubscribers.broadcast(threadId, frame);
      },
      broadcastCloneProgress: (event) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.onboardingCloneProgress, event);
        }
      },
      onOpenExternal: (url) => {
        if (/^https:\/\//i.test(url)) {
          void shell.openExternal(url);
        }
      },
    });
    registerOnboardingHandlers(
      ipcMain,
      desktopServices.onboarding,
      desktopServices.updates,
      () => mainWindow,
      config,
      loadFailedFileUrl,
    );
    registerHomeChatHandlers(
      ipcMain,
      desktopServices.homeChat,
      streamSubscribers,
      () => mainWindow,
      config,
      loadFailedFileUrl,
    );

    desktopServices.homeChat.prewarm().catch((error: unknown) => {
      console.log(`[apex-desktop] event=home-chat-prewarm result=failed error=${String(error)}`);
    });

    if (hasApexProtocolArg(process.argv)) {
      console.log(`[apex-desktop] channel=${config.channel} event=cold-launch result=apex-link`);
    }

    mainWindow = createMainWindow(config);
    mainWindow.on('closed', () => {
      mainWindow = null;
    });
    desktopServices.updates.start();
  });

  // Hold the quit until the services shut down. The worker (2 s) and a file update (5 s)
  // both have a time limit, so this cannot hang.
  let servicesClosed = false;
  app.on('before-quit', (event) => {
    if (servicesClosed || !desktopServices) return;
    event.preventDefault();
    servicesClosed = true;
    void desktopServices
      .close()
      .catch(() => {})
      .finally(() => app.quit());
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
