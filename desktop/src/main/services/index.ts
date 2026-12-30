import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CloneProgressEvent } from '../../shared/onboarding';
import { ApexApi } from './apexApi';
import { ChatFileGate } from './chatFileGate';
import {
  ForkedNodeAgentWorker,
  LocalHomeChatService,
  type StreamFrameBroadcaster,
} from './homeChat/localHomeChatService';
import { LocalHomeChatStore } from './homeChat/localHomeChatStore';
import { BundledGitRepoCloner } from './onboarding/bundledGitRepoCloner';
import { DemoRepoCloner } from './onboarding/demoRepoCloner';
import { OnboardingService, type WorkspaceReadyEvent } from './onboarding/onboardingService';
import { FileOnboardingStore } from './onboarding/onboardingStore';
import { GitRepoUpdater } from './onboarding/repoUpdater';
import { writeTeamRules } from './onboarding/teamRules';
import { WorkspaceUpdateService } from './onboarding/workspaceUpdateService';
import { ApexOrgDirectory } from './orgDirectory/apexOrgDirectory';
import { DemoOrgDirectory } from './orgDirectory/demoOrgDirectory';

export interface DesktopServices {
  onboarding: OnboardingService;
  homeChat: LocalHomeChatService;
  updates: WorkspaceUpdateService;
  close(): Promise<void>;
}

export interface DesktopServicesOptions {
  userDataDir: string;
  appVersion: string;
  env: NodeJS.ProcessEnv;
  /** Apex web origin for this channel. */
  apexOrigin: string;
  /** Session cookies of the signed-in web user. Empty when signed out. */
  getCookieHeader: () => Promise<string>;
  broadcastHomeChatFrame?: StreamFrameBroadcaster;
  broadcastCloneProgress?: (event: CloneProgressEvent) => void;
  onOpenExternal?: (url: string) => void;
}

/** How often the app looks for approvals, new repositories, and changed rules. */
const TEAM_SYNC_INTERVAL_MS = 10 * 60_000;
const DEMO_PROGRESS_STEP_MS = 150;

/**
 * APEX_DESKTOP_ORG_SOURCE=apex (default) reads teams and files from the Apex server.
 * APEX_DESKTOP_ORG_SOURCE=demo shows the full path with sample teams and folders.
 */
function isDemoMode(env: NodeJS.ProcessEnv): boolean {
  const source = env.APEX_DESKTOP_ORG_SOURCE?.trim() || 'apex';
  if (source === 'demo') return true;
  if (source === 'apex') return false;
  throw new Error(`Unknown APEX_DESKTOP_ORG_SOURCE "${source}". Use "apex" or "demo".`);
}

export function createDesktopServices(options: DesktopServicesOptions): DesktopServices {
  const isDemo = isDemoMode(options.env);
  const api = new ApexApi({
    origin: options.apexOrigin,
    getCookieHeader: options.getCookieHeader,
  });

  const homeChatStore = new LocalHomeChatStore(
    path.join(options.userDataDir, 'home-chat-threads.json'),
    path.join(options.userDataDir, 'scratch-workspace'),
  );
  const workerScriptPath = path.resolve(
    __dirname,
    'homeChat',
    'agentWorkerEntry.js',
  );
  const worker = new ForkedNodeAgentWorker(
    workerScriptPath,
    options.env,
    options.onOpenExternal,
  );
  const chatFileGate = new ChatFileGate();
  const homeChat = new LocalHomeChatService(
    homeChatStore,
    worker,
    options.broadcastHomeChatFrame ?? (() => {}),
    chatFileGate,
    // Demo teams do not exist on the server, so demo mode keeps this computer's access.
    isDemo ? undefined : () => api.getChatToken(),
  );

  const updates = new WorkspaceUpdateService({
    updater: new GitRepoUpdater({ authProvider: api }),
    gate: chatFileGate,
    getTargets: () => (isDemo ? [] : onboarding.listUpdateTargets()),
    log: (message) => console.log(`[apex-desktop] ${message}`),
  });

  let workspaceWork: Promise<void> = Promise.resolve();
  const applyWorkspace = (event: WorkspaceReadyEvent): void => {
    // One at a time, so two checks never write the rule files together.
    workspaceWork = workspaceWork
      .then(async () => {
        const rulesChanged = await writeTeamRules(event.workspaceDir, event.teams);
        const current = await homeChat.getWorkspaceState();
        if (event.downloaded && current.workspaceDir !== event.workspaceDir) {
          await homeChat.setWorkspaceDir(event.workspaceDir);
        }
        if (rulesChanged) homeChat.reloadRules();
      })
      .catch((error: unknown) => {
        console.log(`[apex-desktop] event=workspace-setup result=failed error=${String(error)}`);
      });
    if (event.downloaded) updates.updateNow();
  };

  const demoDirectory = isDemo ? new DemoOrgDirectory() : null;
  // Demo data uses its own file and folder, so it never mixes with real files.
  const onboarding: OnboardingService = new OnboardingService({
    directory: demoDirectory ?? new ApexOrgDirectory(api),
    store: new FileOnboardingStore(
      path.join(options.userDataDir, isDemo ? 'onboarding-demo.json' : 'onboarding.json'),
    ),
    cloner: isDemo
      ? new DemoRepoCloner(DEMO_PROGRESS_STEP_MS)
      : new BundledGitRepoCloner({ authProvider: api }),
    defaultCloneParentDir: path.join(os.homedir(), isDemo ? 'ApexReposDemo' : 'ApexRepos'),
    onCloneProgress: options.broadcastCloneProgress,
    onWorkspaceReady: applyWorkspace,
    onWorkspaceCleared: () => {
      updates.reset();
      // No user means a full reset. A folder change keeps the user and the teams.
      if (!onboarding.getState().user) demoDirectory?.reset();
    },
  });

  const teamSyncTimer = setInterval(() => {
    void onboarding.syncTeams().catch(() => {});
  }, TEAM_SYNC_INTERVAL_MS);
  teamSyncTimer.unref();

  // A finished onboarding from an earlier launch points the agent at the
  // project folder, so chats run in the cloned repos with no extra setup.
  const savedWorkspaceDir = onboarding.getWorkspaceDir();
  if (savedWorkspaceDir && fs.existsSync(savedWorkspaceDir)) {
    void (async () => {
      try {
        const workspace = await homeChat.getWorkspaceState();
        if (workspace.workspaceDir !== savedWorkspaceDir) {
          await homeChat.setWorkspaceDir(savedWorkspaceDir);
        }
      } catch {
        // Scratch workspace stays. The user can pick a folder in the agent bar.
      }
    })();
  }

  return {
    onboarding,
    homeChat,
    updates,
    close: async () => {
      clearInterval(teamSyncTimer);
      onboarding.close();
      await Promise.all([
        homeChat.close().catch(() => {}),
        updates.close().catch(() => {}),
      ]);
    },
  };
}
