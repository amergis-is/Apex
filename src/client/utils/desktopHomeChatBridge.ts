import type {
  ChatThread,
  ChatThreadSearchResult,
  ChatThreadSummary,
  StartChatRequest,
} from '../../shared/types/chat';
import type {
  HarnessCommandBody,
  HarnessReceipt,
  HarnessThreadSnapshot,
} from '../../shared/types/chatHarness';

export interface DesktopWorkspaceState {
  workspaceDir: string;
  isDefaultScratch: boolean;
}

export interface DesktopCursorAuthStatus {
  authenticated: boolean;
  source: 'apex' | 'api-key' | 'cursor-login' | 'none';
}

export interface ApexDesktopHomeChatBridge {
  startHomeChatThread?: (
    request: StartChatRequest & { workspaceDir?: string },
  ) => Promise<{ threadId: string; thread: ChatThread }>;
  getHomeChatThread?: (threadId: string) => Promise<ChatThread | null>;
  listHomeChatThreads?: (query?: {
    limit?: number;
    project?: string | null;
    q?: string | null;
    flaggedOnly?: boolean;
  }) => Promise<Array<ChatThreadSummary | ChatThreadSearchResult>>;
  deleteHomeChatThread?: (threadId: string) => Promise<{ ok: boolean }>;
  flagHomeChatThread?: (
    threadId: string,
    flagged: boolean,
  ) => Promise<{ flagged: boolean; flaggedAt: string | null }>;
  getHomeChatSnapshot?: (threadId: string) => Promise<HarnessThreadSnapshot | null>;
  sendHomeChatCommand?: (
    threadId: string,
    body: HarnessCommandBody,
  ) => Promise<HarnessReceipt>;
  subscribeHomeChatStream?: (
    threadId: string,
    onFrame: (frame: Record<string, unknown>) => void,
  ) => () => void;
  getHomeChatWorkspace?: () => Promise<DesktopWorkspaceState>;
  pickHomeChatWorkspace?: () => Promise<DesktopWorkspaceState | null>;
  getHomeChatCursorAuth?: () => Promise<DesktopCursorAuthStatus>;
  signInHomeChatCursor?: () => Promise<DesktopCursorAuthStatus>;
}

export function getDesktopHomeChatBridge(): ApexDesktopHomeChatBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as Window & { apexDesktop?: ApexDesktopHomeChatBridge }).apexDesktop;
  if (!candidate || typeof candidate !== 'object') return null;
  if (typeof candidate.startHomeChatThread !== 'function') return null;
  return candidate;
}

export function isDesktopApp(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean((window as Window & { apexDesktop?: unknown }).apexDesktop);
}

export type DesktopOnboardingStep =
  | 'sign-in'
  | 'select-team'
  | 'waiting'
  | 'clone'
  | 'complete';

export interface DesktopOnboardingUser {
  id: string;
  displayName: string;
  email: string;
  orgName: string;
  authMode: 'demo' | 'sso';
}

export interface DesktopOrgRepo {
  id: string;
  name: string;
  projectName: string;
  defaultBranch?: string;
  remoteUrl?: string;
}

export interface DesktopOrgTeam {
  id: string;
  name: string;
  status: 'none' | 'pending' | 'approved' | 'rejected';
  repositoryNames: string[];
  repos: DesktopOrgRepo[];
  description: string;
  rules: string;
}

export interface DesktopRepoCloneRecord {
  repoId: string;
  localPath: string;
  status: 'cloned' | 'existing' | 'demo';
}

export interface DesktopOnboardingState {
  step: DesktopOnboardingStep;
  user: DesktopOnboardingUser | null;
  /** Every enabled team, with the user's status in each one. */
  teams: DesktopOrgTeam[];
  /** Repositories of the approved teams, without duplicates. */
  repos: DesktopOrgRepo[];
  clones: DesktopRepoCloneRecord[];
  cloneParentDir: string;
  /** True while files download, also after the first setup. */
  downloading: boolean;
  /** Platform admin signed in and chose to skip setup. */
  skippedForAdmin: boolean;
  /** True after the user pressed Stop, until a download starts again. */
  downloadStopped?: boolean;
  /** True when the signed-in web user is a platform (Super) admin. */
  isPlatformAdmin?: boolean;
}

export interface DesktopCloneProgressEvent {
  type: 'started' | 'progress' | 'cloned' | 'failed' | 'cancelled' | 'complete';
  repoId?: string;
  repoName?: string;
  percent?: number;
  /** What the download does now, for example the size and speed. */
  detail?: string;
  localPath?: string;
  status?: 'cloned' | 'existing' | 'demo';
  error?: string;
}

export interface DesktopWorkspaceUpdateStatus {
  available: boolean;
  updating: boolean;
  waitingForChat: boolean;
  lastUpdatedAt: string | null;
  repos: Array<{
    repoId: string;
    state: 'current' | 'updated' | 'paused' | 'failed';
    message?: string;
  }>;
}

export interface ApexDesktopOnboardingBridge {
  getOnboardingState?: () => Promise<DesktopOnboardingState>;
  joinTeams?: (teamIds: string[]) => Promise<DesktopOnboardingState>;
  cancelTeamRequest?: (teamId: string) => Promise<DesktopOnboardingState>;
  cancelClone?: () => Promise<DesktopOnboardingState>;
  pickCloneParentDir?: () => Promise<string | null>;
  subscribeCloneProgress?: (
    onEvent: (event: DesktopCloneProgressEvent) => void,
  ) => () => void;
  resetOnboarding?: () => Promise<DesktopOnboardingState>;
  startBackgroundClone?: () => Promise<DesktopOnboardingState>;
  startWorkspaceSetup?: () => Promise<DesktopOnboardingState>;
  skipForAdmin?: () => Promise<DesktopOnboardingState>;
  getWorkspaceUpdateStatus?: () => Promise<DesktopWorkspaceUpdateStatus>;
  updateWorkspaceNow?: () => Promise<DesktopWorkspaceUpdateStatus>;
}

export function getDesktopOnboardingBridge(): ApexDesktopOnboardingBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = (
    window as Window & { apexDesktop?: ApexDesktopOnboardingBridge }
  ).apexDesktop;
  if (!candidate || typeof candidate !== 'object') return null;
  if (typeof candidate.getOnboardingState !== 'function') return null;
  return candidate;
}

const SNAPSHOT_PATH_RE = /^\/api\/harness\/threads\/([^/?#]+)\/snapshot$/;
const COMMANDS_PATH_RE = /^\/api\/harness\/threads\/([^/?#]+)\/commands$/;
const STREAM_PATH_RE = /^\/api\/interactive\/threads\/([^/?#]+)\/stream(?:\?.*)?$/;

function toPathname(input: RequestInfo | URL): string {
  if (typeof input === 'string') {
    try {
      return new URL(input, window.location.origin).pathname;
    } catch {
      return input;
    }
  }
  if (input instanceof URL) {
    return input.pathname;
  }
  try {
    return new URL(input.url, window.location.origin).pathname;
  } catch {
    return input.url;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

class DesktopIpcWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readyState = DesktopIpcWebSocket.CONNECTING;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  private unsubscribe: (() => void) | null = null;
  private openTimer: number | null = null;

  constructor(
    private readonly threadId: string,
    private readonly bridge: ApexDesktopHomeChatBridge,
  ) {
    if (!this.bridge.subscribeHomeChatStream) {
      this.readyState = DesktopIpcWebSocket.CLOSED;
      return;
    }
    this.unsubscribe = this.bridge.subscribeHomeChatStream(this.threadId, (frame) => {
      if (this.readyState !== DesktopIpcWebSocket.OPEN) return;
      const ev = new MessageEvent('message', {
        data: JSON.stringify(frame),
      });
      this.onmessage?.(ev);
    });
    this.openTimer = window.setTimeout(() => {
      this.openTimer = null;
      if (this.readyState !== DesktopIpcWebSocket.CONNECTING) return;
      this.readyState = DesktopIpcWebSocket.OPEN;
      this.onopen?.(new Event('open'));
    }, 0);
  }

  send(raw: string): void {
    if (this.readyState !== DesktopIpcWebSocket.OPEN) {
      throw new Error('Desktop IPC stream is not open');
    }
    if (!this.bridge.sendHomeChatCommand) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (parsed.type !== 'command') return;
    const { type: _omit, ...commandBody } = parsed;
    void this.bridge
      .sendHomeChatCommand(
        this.threadId,
        commandBody as unknown as HarnessCommandBody,
      )
      .catch((err: unknown) => {
        const commandId =
          typeof commandBody.commandId === 'string' ? commandBody.commandId : undefined;
        const errFrame = {
          type: 'error',
          code: err instanceof Error ? err.message : 'ipc-command-failed',
          ...(commandId ? { commandId } : {}),
        };
        if (this.readyState === DesktopIpcWebSocket.OPEN) {
          this.onmessage?.(
            new MessageEvent('message', { data: JSON.stringify(errFrame) }),
          );
        }
      });
  }

  close(): void {
    if (this.openTimer !== null) {
      window.clearTimeout(this.openTimer);
      this.openTimer = null;
    }
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.readyState === DesktopIpcWebSocket.CLOSED) return;
    this.readyState = DesktopIpcWebSocket.CLOSED;
    this.onclose?.(new CloseEvent('close'));
  }
}

export function createDesktopConnectionOverrides(): {
  fetchImpl?: typeof fetch;
  webSocketFactory?: (url: string) => WebSocket;
} {
  const bridge = getDesktopHomeChatBridge();
  if (!bridge) return {};

  const fetchImpl: typeof fetch = async (input, init) => {
    const pathname = toPathname(input);
    const snapMatch = SNAPSHOT_PATH_RE.exec(pathname);
    if (snapMatch && (!init?.method || init.method.toUpperCase() === 'GET')) {
      const threadId = decodeURIComponent(snapMatch[1]);
      const snap = await bridge.getHomeChatSnapshot?.(threadId);
      if (!snap) {
        return jsonResponse({ error: 'Thread not found' }, 404);
      }
      return jsonResponse(snap, 200);
    }

    const cmdMatch = COMMANDS_PATH_RE.exec(pathname);
    if (cmdMatch && init?.method?.toUpperCase() === 'POST') {
      const threadId = decodeURIComponent(cmdMatch[1]);
      const rawBody = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
      const receipt = await bridge.sendHomeChatCommand?.(
        threadId,
        rawBody as HarnessCommandBody,
      );
      if (!receipt) {
        return jsonResponse({ error: 'Desktop bridge unavailable' }, 500);
      }
      return jsonResponse(receipt, 200);
    }

    return globalThis.fetch(input, init);
  };

  const webSocketFactory = (url: string): WebSocket => {
    let parsedPath = url;
    try {
      parsedPath = new URL(url).pathname;
    } catch {
      // Keep raw string when URL parsing fails.
    }
    const streamMatch = STREAM_PATH_RE.exec(parsedPath);
    if (streamMatch) {
      const threadId = decodeURIComponent(streamMatch[1]);
      return new DesktopIpcWebSocket(threadId, bridge) as unknown as WebSocket;
    }
    return new WebSocket(url);
  };

  return { fetchImpl, webSocketFactory };
}
