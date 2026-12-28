import type { IpcMainInvokeEvent } from 'electron';
import { IPC_CHANNELS } from '../shared/bridge';
import type { ChannelConfig } from './channel';
import { isAllowedIpcSender } from './ipc';
import type { OnboardingService } from './services/onboarding/onboardingService';

export function registerOnboardingHandlers(
  ipcMain: Electron.IpcMain,
  onboarding: OnboardingService,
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

  handle(IPC_CHANNELS.getOnboardingState, () => onboarding.getState());
  handle(IPC_CHANNELS.signInDemo, () => onboarding.signIn());
  handle(IPC_CHANNELS.listProjects, () => onboarding.listProjects());
  handle(IPC_CHANNELS.selectProject, (projectId) => {
    if (typeof projectId !== 'string' || !projectId) throw new Error('projectId is required');
    return onboarding.selectProject(projectId);
  });
  handle(IPC_CHANNELS.listRepos, () => onboarding.listRepos());
  handle(IPC_CHANNELS.selectRepos, (repoIds) => {
    if (!Array.isArray(repoIds) || !repoIds.every((id) => typeof id === 'string')) {
      throw new Error('repoIds must be a list of strings');
    }
    return onboarding.selectRepos(repoIds);
  });
  handle(IPC_CHANNELS.resetOnboarding, () => onboarding.reset());
}
