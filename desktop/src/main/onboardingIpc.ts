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
  handle(IPC_CHANNELS.joinTeams, (teamIds) => {
    if (
      !Array.isArray(teamIds) ||
      teamIds.length === 0 ||
      !teamIds.every((id): id is string => typeof id === 'string' && id.length > 0)
    ) {
      throw new Error('Select at least one team');
    }
    return onboarding.joinTeams(teamIds);
  });
  handle(IPC_CHANNELS.cancelTeamRequest, (teamId) => {
    if (typeof teamId !== 'string' || !teamId) throw new Error('teamId is required');
    return onboarding.cancelTeamRequest(teamId);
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
  handle(IPC_CHANNELS.resetOnboarding, () => {
    onboarding.reset();
    return onboarding.ensureStarted();
  });
  handle(IPC_CHANNELS.startBackgroundClone, () => onboarding.startBackgroundClone());
  handle(IPC_CHANNELS.startWorkspaceSetup, () => onboarding.startWorkspaceSetup());
  handle(IPC_CHANNELS.skipForAdmin, () => onboarding.skipForAdmin());
  handle(IPC_CHANNELS.getWorkspaceUpdateStatus, () => updates.getStatus());
  handle(IPC_CHANNELS.updateWorkspaceNow, () => {
    // Also looks for repositories that a team added. A failure waits for the next check.
    void onboarding.syncTeams().catch(() => {});
    return updates.updateNow();
  });
}
