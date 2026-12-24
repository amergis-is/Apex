import os from 'node:os';
import path from 'node:path';
import type { CloneProgressEvent, OrgTeamBundle } from '../../shared/onboarding';
import { ChatFileGate } from './chatFileGate';
import {
  ForkedNodeAgentWorker,
  LocalHomeChatService,
  type StreamFrameBroadcaster,
} from './homeChat/localHomeChatService';
import { LocalHomeChatStore } from './homeChat/localHomeChatStore';
import { DemoIdentityProvider } from './identity/demoIdentityProvider';
import { McpStdioClient } from './mcp/mcpStdioClient';
import { BundledGitRepoCloner } from './onboarding/bundledGitRepoCloner';
import { DemoRepoCloner } from './onboarding/demoRepoCloner';
import { OnboardingService } from './onboarding/onboardingService';
import { FileOnboardingStore } from './onboarding/onboardingStore';
import { EnvPatAuthProvider, type RepoCloner } from './onboarding/repoCloner';
import { GitRepoUpdater } from './onboarding/repoUpdater';
import { WorkspaceUpdateService } from './onboarding/workspaceUpdateService';
import { AdoMcpOrgDirectory } from './orgDirectory/adoMcpOrgDirectory';
import { DemoOrgDirectory } from './orgDirectory/demoOrgDirectory';
import type { OrgDirectory } from './orgDirectory/types';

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
  broadcastHomeChatFrame?: StreamFrameBroadcaster;
  broadcastCloneProgress?: (event: CloneProgressEvent) => void;
  onOpenExternal?: (url: string) => void;
  fetchDesktopTeamBundles?: () => Promise<OrgTeamBundle[] | null>;
  /** Server-verified Super Admin check for the signed-in web user. */
  isPlatformAdmin?: () => Promise<boolean>;
}

const ADO_ORG_PATTERN = /^[A-Za-z0-9._-]+$/;

type OrgSource = 'demo' | 'ado-mcp';

function getOrgSource(options: DesktopServicesOptions): OrgSource {
  const source = options.env.APEX_DESKTOP_ORG_SOURCE ?? 'demo';
  if (source === 'demo' || source === 'ado-mcp') return source;
  throw new Error(`Unknown APEX_DESKTOP_ORG_SOURCE "${source}"`);
}

/**
 * APEX_DESKTOP_ORG_SOURCE=demo (default) uses fixture projects and repos.
 * APEX_DESKTOP_ORG_SOURCE=ado-mcp reads them from the Azure DevOps MCP server
 * for the org in APEX_DESKTOP_ADO_ORG.
 */
export function createOrgDirectory(options: DesktopServicesOptions): OrgDirectory {
  if (getOrgSource(options) === 'demo') return new DemoOrgDirectory();

  const org = options.env.APEX_DESKTOP_ADO_ORG;
  if (!org || !ADO_ORG_PATTERN.test(org)) {
    throw new Error('APEX_DESKTOP_ADO_ORG must be set to a valid Azure DevOps organization name');
  }
  const client = new McpStdioClient({
    command: 'npx',
    args: ['-y', '@azure-devops/mcp', org],
    clientVersion: options.appVersion,
  });
  return new AdoMcpOrgDirectory(client, {
    adoOrg: org,
    fetchBundles: options.fetchDesktopTeamBundles,
  });
}

/**
 * Demo mode creates local folders only. Real mode clones with the bundled git
 * binary (dugite). The token comes from APEX_DESKTOP_ADO_PAT in Phase 1.
 */
export function createRepoCloner(options: DesktopServicesOptions): RepoCloner {
  if (getOrgSource(options) === 'demo') return new DemoRepoCloner();
  return new BundledGitRepoCloner({
    authProvider: new EnvPatAuthProvider(options.env),
  });
}

export function createDesktopServices(options: DesktopServicesOptions): DesktopServices {
  const directory = createOrgDirectory(options);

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
  );

  const isDemo = getOrgSource(options) === 'demo';
  const updates = new WorkspaceUpdateService({
    updater: new GitRepoUpdater({ authProvider: new EnvPatAuthProvider(options.env) }),
    gate: chatFileGate,
    getTargets: () => (isDemo ? [] : onboarding.listUpdateTargets()),
    log: (message) => console.log(`[apex-desktop] ${message}`),
  });

  const onboarding: OnboardingService = new OnboardingService({
    identity: new DemoIdentityProvider(),
    directory,
    store: new FileOnboardingStore(path.join(options.userDataDir, 'onboarding.json')),
    cloner: createRepoCloner(options),
    defaultCloneParentDir: path.join(os.homedir(), 'ApexRepos'),
    onCloneProgress: options.broadcastCloneProgress,
    onWorkspaceReady: (workspaceDir) => {
      void homeChat.setWorkspaceDir(workspaceDir).catch(() => {});
      updates.updateNow();
    },
    onWorkspaceCleared: () => updates.reset(),
    isPlatformAdmin: options.isPlatformAdmin,
  });

  // A finished onboarding from an earlier launch points the agent at the
  // project folder, so chats run in the cloned repos with no extra setup.
  const bootState = onboarding.getState();
  if (bootState.step === 'complete' && bootState.clones.length > 0) {
    const projectDir = path.dirname(bootState.clones[0].localPath);
    void (async () => {
      try {
        const workspace = await homeChat.getWorkspaceState();
        if (workspace.workspaceDir !== projectDir) {
          await homeChat.setWorkspaceDir(projectDir);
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
      onboarding.close();
      await Promise.all([
        directory.close().catch(() => {}),
        homeChat.close().catch(() => {}),
        updates.close().catch(() => {}),
      ]);
    },
  };
}
