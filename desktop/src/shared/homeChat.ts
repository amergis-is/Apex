export type DesktopChatMessageRole = 'user' | 'agent' | 'tool' | 'system';

export interface DesktopChatAttachment {
  id: string;
  name: string;
  type: string;
  size: number;
  content: string;
  encoding?: 'base64';
}

export interface DesktopChatAttachmentMeta {
  id: string;
  name: string;
  type: string;
  size: number;
  path?: string;
}

export interface DesktopAgentActivityToolItem {
  id: string;
  toolName: string;
  status: 'running' | 'completed' | 'error';
  target?: string | null;
  result?: string;
}

export interface DesktopAgentActivityItem {
  id: string;
  kind: 'thinking' | 'tool' | 'tool-group' | 'summary';
  text?: string;
  toolName?: string;
  status?: 'running' | 'completed' | 'error' | 'fallback';
  target?: string | null;
  result?: string;
  tools?: ReadonlyArray<DesktopAgentActivityToolItem>;
}

export interface DesktopChatMessage {
  id: string;
  role: DesktopChatMessageRole;
  text: string;
  ts: string;
  toolName?: string;
  toolInput?: Record<string, unknown>;
  attachments?: DesktopChatAttachmentMeta[];
  hidden?: boolean;
  commandId?: string;
  activity?: DesktopAgentActivityItem[];
}

export type DesktopChatThreadStatus = 'idle' | 'running' | 'error' | 'closed';

export interface DesktopChatThreadKickoff {
  project: string;
  repo: string;
  branch?: string;
  model?: string;
  skillPath?: string;
  pillLabel?: string;
  pillDescription?: string;
}

export interface DesktopChatThread {
  id: string;
  userId: string;
  kickoff: DesktopChatThreadKickoff;
  messages: DesktopChatMessage[];
  status: DesktopChatThreadStatus;
  cursorAgentId?: string;
  activeRunId?: string;
  workspaceDir: string;
  lastError?: string;
  flagged: boolean;
  flaggedAt?: string;
  harnessArea?: 'agent-home' | null;
  harnessVersion?: number | null;
  createdAt: string;
  lastActivityAt: string;
}

export interface DesktopChatThreadSummary {
  id: string;
  userId: string;
  title: string;
  status: DesktopChatThreadStatus;
  kickoff: Pick<
    DesktopChatThreadKickoff,
    'project' | 'repo' | 'skillPath' | 'pillLabel' | 'pillDescription'
  >;
  messagePreview?: string;
  flagged: boolean;
  flaggedAt?: string;
  harnessArea?: 'agent-home' | null;
  harnessVersion?: number | null;
  createdAt: string;
  lastActivityAt: string;
  match?: {
    messageId: string;
    role: 'user' | 'agent';
    snippet: string;
    matchedAt: string;
  };
  titleOnly?: boolean;
}

export interface DesktopStartChatRequest {
  kickoff: DesktopChatThreadKickoff;
  workspaceDir?: string;
}

export interface DesktopListThreadsQuery {
  limit?: number;
  project?: string | null;
  q?: string | null;
  flaggedOnly?: boolean;
}

export type DesktopHarnessCommandKind =
  | 'send'
  | 'steer'
  | 'summarize'
  | 'cancel'
  | 'retry';

export type DesktopHarnessCommandBody =
  | {
      commandId: string;
      kind: 'send';
      text: string;
      model?: string;
      skill?: { name: string; path: string };
      attachments?: DesktopChatAttachment[];
    }
  | {
      commandId: string;
      kind: 'steer';
      text: string;
    }
  | {
      commandId: string;
      kind: 'summarize';
    }
  | {
      commandId: string;
      kind: 'cancel';
    }
  | {
      commandId: string;
      kind: 'retry';
      runId: string;
    };

export interface DesktopHarnessReceipt {
  commandId: string;
  kind: DesktopHarnessCommandKind;
  status: 'accepted' | 'queued' | 'applied' | 'rejected';
  reason?: string;
  runId?: string;
  updatedAt: string;
}

export interface DesktopHarnessSummaryMarker {
  id: string;
  source: 'auto' | 'user';
  fallback: boolean;
  createdAt: string;
}

export interface DesktopHarnessThreadState {
  threadStatus: DesktopChatThreadStatus;
  activeRunId: string | null;
  phase: 'idle' | 'starting' | 'thinking' | 'tool' | 'answering' | 'summarizing' | 'reconnecting';
  harnessArea: 'agent-home' | null;
  pendingCommands: Array<{
    commandId: string;
    kind: DesktopHarnessCommandKind;
    status: 'accepted' | 'queued';
  }>;
  latestSummary: DesktopHarnessSummaryMarker | null;
  canWrite?: boolean;
}

export interface DesktopHarnessSnapshot {
  messages: DesktopChatMessage[];
  state: DesktopHarnessThreadState;
  latestSummary: DesktopHarnessSummaryMarker | null;
  canWrite?: boolean;
}

export interface DesktopStreamPushPayload {
  threadId: string;
  frame: Record<string, unknown>;
}

export interface DesktopWorkspaceState {
  workspaceDir: string;
  isDefaultScratch: boolean;
}

export interface DesktopCursorAuthStatus {
  authenticated: boolean;
  source: 'api-key' | 'cursor-login' | 'none';
}

export interface DesktopModelOption {
  id: string;
  displayName: string;
}

export interface DesktopRestartWorkerResult {
  ok: boolean;
  reason?: 'run_active';
}
