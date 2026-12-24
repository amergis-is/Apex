import { dialog, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { IPC_CHANNELS } from '../shared/bridge';
import type { ChannelConfig } from './channel';
import { isAllowedIpcSender } from './ipc';
import type { OnboardingService } from './services/onboarding/onboardingService';
import type { WorkspaceUpdateService } from './services/onboarding/workspaceUpdateService';

export function registerOnboardingHandlers(
  ipcMain: Electron.IpcMain,
  onboarding: OnboardingService,
  updates: WorkspaceUpdateService,
  getMainWindow: () => BrowserWindow | null,
  config: ChannelConfig,
  loadFailedFileUrl: string
): void {
  const handle = <T>(channel: string, run: (...args: unknown[]) => Promise<T> | T): void => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (!isAllowedIpcSender(event.senderFrame?.url, config, loadFailedFileUrl)) {
        throw new Error('IPC sender origin is not allowed');
      }
      return run(...args);
    });
  };

  handle(IPC_CHANNELS.getOnboardingState, async () => onboarding.ensureStarted());
  handle(IPC_CHANNELS.signInDemo, () => onboarding.signIn());
  handle(IPC_CHANNELS.listTeams, () => onboarding.listTeams());
  handle(IPC_CHANNELS.selectTeam, (teamId) => {
    if (typeof teamId !== 'string' || !teamId) throw new Error('teamId is required');
    return onboarding.selectTeam(teamId);
  });
  handle(IPC_CHANNELS.cloneSelectedRepos, () => onboarding.cloneSelectedRepos());
  handle(IPC_CHANNELS.cancelClone, () => onboarding.cancelClone());
  handle(IPC_CHANNELS.pickCloneParentDir, async () => {
    const win = getMainWindow();
    const dialogOptions: Electron.OpenDialogOptions = {
      title: 'Select a folder for Apex files',
      properties: ['openDirectory', 'createDirectory'],
    };
    const result = win
      ? await dialog.showOpenDialog(win, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions);
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    onboarding.setCloneParentDir(result.filePaths[0]);
    return onboarding.getState().cloneParentDir;
  });
  handle(IPC_CHANNELS.resetOnboarding, () => onboarding.reset());
  handle(IPC_CHANNELS.startBackgroundClone, () => onboarding.startBackgroundClone());
  handle(IPC_CHANNELS.startWorkspaceSetup, () => onboarding.startWorkspaceSetup());
  handle(IPC_CHANNELS.skipForAdmin, () => onboarding.skipForAdmin());
  handle(IPC_CHANNELS.getWorkspaceUpdateStatus, () => updates.getStatus());
  handle(IPC_CHANNELS.updateWorkspaceNow, () => updates.updateNow());
}
