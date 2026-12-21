import path from 'node:path';
import {
  ForkedNodeAgentWorker,
  LocalHomeChatService,
  type StreamFrameBroadcaster,
} from './homeChat/localHomeChatService';
import { LocalHomeChatStore } from './homeChat/localHomeChatStore';
import { DemoIdentityProvider } from './identity/demoIdentityProvider';
import { McpStdioClient } from './mcp/mcpStdioClient';
import { OnboardingService } from './onboarding/onboardingService';
import { FileOnboardingStore } from './onboarding/onboardingStore';
import { AdoMcpOrgDirectory } from './orgDirectory/adoMcpOrgDirectory';
import { DemoOrgDirectory } from './orgDirectory/demoOrgDirectory';
import type { OrgDirectory } from './orgDirectory/types';

export interface DesktopServices {
  onboarding: OnboardingService;
  homeChat: LocalHomeChatService;
  close(): Promise<void>;
}

export interface DesktopServicesOptions {
  userDataDir: string;
  appVersion: string;
  env: NodeJS.ProcessEnv;
  broadcastHomeChatFrame?: StreamFrameBroadcaster;
  onOpenExternal?: (url: string) => void;
}

const ADO_ORG_PATTERN = /^[A-Za-z0-9._-]+$/;

/**
 * APEX_DESKTOP_ORG_SOURCE=demo (default) uses fixture projects and repos.
 * APEX_DESKTOP_ORG_SOURCE=ado-mcp reads them from the Azure DevOps MCP server
 * for the org in APEX_DESKTOP_ADO_ORG.
 */
export function createOrgDirectory(options: DesktopServicesOptions): OrgDirectory {
  const source = options.env.APEX_DESKTOP_ORG_SOURCE ?? 'demo';
  if (source === 'demo') return new DemoOrgDirectory();

  if (source !== 'ado-mcp') {
    throw new Error(`Unknown APEX_DESKTOP_ORG_SOURCE "${source}"`);
  }
  const org = options.env.APEX_DESKTOP_ADO_ORG;
  if (!org || !ADO_ORG_PATTERN.test(org)) {
    throw new Error('APEX_DESKTOP_ADO_ORG must be set to a valid Azure DevOps organization name');
  }
  const client = new McpStdioClient({
    command: 'npx',
    args: ['-y', '@azure-devops/mcp', org],
    clientVersion: options.appVersion,
  });
  return new AdoMcpOrgDirectory(client);
}

export function createDesktopServices(options: DesktopServicesOptions): DesktopServices {
  const directory = createOrgDirectory(options);
  const onboarding = new OnboardingService({
    identity: new DemoIdentityProvider(),
    directory,
    store: new FileOnboardingStore(path.join(options.userDataDir, 'onboarding.json')),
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
  const homeChat = new LocalHomeChatService(
    homeChatStore,
    worker,
    options.broadcastHomeChatFrame ?? (() => {}),
  );

  return {
    onboarding,
    homeChat,
    close: async () => {
      await Promise.all([
        directory.close().catch(() => {}),
        homeChat.close().catch(() => {}),
      ]);
    },
  };
}
