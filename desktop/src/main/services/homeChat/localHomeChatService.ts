import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DesktopChatAttachment,
  DesktopChatThread,
  DesktopChatThreadSummary,
  DesktopCursorAuthStatus,
  DesktopHarnessCommandBody,
  DesktopHarnessReceipt,
  DesktopHarnessSnapshot,
  DesktopHarnessThreadState,
  DesktopListThreadsQuery,
  DesktopStartChatRequest,
  DesktopWorkspaceState,
} from '../../../shared/homeChat';
import { ChatFileGate } from '../chatFileGate';
import type {
  ChatCredential,
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from './agentWorkerProtocol';
import { LocalHomeChatStore, type StoredHomeChatThread } from './localHomeChatStore';

export interface AgentWorkerTransport {
  send(msg: WorkerInboundMessage): void;
  onMessage(listener: (msg: WorkerOutboundMessage) => void): () => void;
  /** Reports that the worker process stopped, so its turns cannot report an end. */
  onExit?(listener: () => void): () => void;
  close(): Promise<void>;
}

function readCursorApiKeyFromDotEnv(repoRootDir: string): string | undefined {
  for (const name of ['.env.local', '.env']) {
    const envPath = path.join(repoRootDir, name);
    try {
      if (!fs.existsSync(envPath)) continue;
      const content = fs.readFileSync(envPath, 'utf8');
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const match = /^CURSOR_API_KEY\s*=\s*(.+)$/.exec(trimmed);
        if (match) {
          const val = match[1].trim().replace(/^['"]|['"]$/g, '');
          if (val) return val;
        }
      }
    } catch {
      // Ignore unreadable env files.
    }
  }
  return undefined;
}

export class ForkedNodeAgentWorker implements AgentWorkerTransport {
  private child: ChildProcess | null = null;
  private readonly listeners = new Set<(msg: WorkerOutboundMessage) => void>();
  private readonly exitListeners = new Set<() => void>();

  constructor(
    private readonly workerScriptPath: string,
    private readonly env: NodeJS.ProcessEnv,
    private readonly onOpenExternal?: (url: string) => void,
  ) {}

  private ensureSpawned(): ChildProcess {
    if (this.child && !this.child.killed && this.child.connected) {
      return this.child;
    }
    const repoRoot = path.resolve(__dirname, '..', '..', '..', '..', '..');
    const fallbackKey = !this.env.CURSOR_API_KEY
      ? readCursorApiKeyFromDotEnv(repoRoot)
      : undefined;

    const child = fork(this.workerScriptPath, [], {
      env: {
        ...this.env,
        ...(fallbackKey ? { CURSOR_API_KEY: fallbackKey } : {}),
        ELECTRON_RUN_AS_NODE: '1',
      },
      // stdout is ignored so an unread pipe cannot fill up and block the worker.
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });
    this.child = child;

    child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(`[agent-worker] ${chunk}`));

    child.on('message', (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return;
      const msg = raw as WorkerOutboundMessage;
      if (msg.type === 'open-external') {
        this.onOpenExternal?.(msg.url);
        return;
      }
      for (const listener of this.listeners) {
        listener(msg);
      }
    });

    child.on('exit', () => {
      if (this.child === child) {
        this.child = null;
        for (const listener of this.exitListeners) listener();
      }
    });

    return child;
  }

  send(msg: WorkerInboundMessage): void {
    const child = this.ensureSpawned();
    child.send(msg);
  }

  onMessage(listener: (msg: WorkerOutboundMessage) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  onExit(listener: () => void): () => void {
    this.exitListeners.add(listener);
    return () => {
      this.exitListeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.killed) return;
    const requestId = randomUUID();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore kill errors.
        }
        resolve();
      }, 2_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      if (child.connected) {
        child.send({ type: 'shutdown', requestId } satisfies WorkerInboundMessage);
      } else {
        child.kill();
      }
    });
  }
}

interface LastFailedTurn {
  runId: string;
  prompt: string;
  model: string;
  attachments?: DesktopChatAttachment[];
}

export type StreamFrameBroadcaster = (
  threadId: string,
  frame: Record<string, unknown>,
) => void;

// Model used for the spare agent created at startup. Matches the chat default.
const PREWARM_MODEL = 'composer-2.5';

export class LocalHomeChatService {
  private readonly activePhases = new Map<
    string,
    DesktopHarnessThreadState['phase']
  >();
  private readonly lastFailedTurns = new Map<string, LastFailedTurn>();
  private readonly pendingWorkerRequests = new Map<
    string,
    (msg: WorkerOutboundMessage) => void
  >();
  /** Threads with a turn that waits for the file gate. Blocks a second send. */
  private readonly startingThreads = new Set<string>();
  private readonly unsubscribeWorker: () => void;
  private readonly unsubscribeWorkerExit: (() => void) | undefined;

  constructor(
    private readonly store: LocalHomeChatStore,
    private readonly worker: AgentWorkerTransport,
    private readonly broadcastFrame: StreamFrameBroadcaster,
    private readonly fileGate: ChatFileGate = new ChatFileGate(),
    /** Gets the Apex token. Null or absent means this computer's own Cursor access. */
    private readonly chatToken?: () => Promise<string | null>,
  ) {
    this.unsubscribeWorker = this.worker.onMessage((msg) => {
      void this.handleWorkerMessage(msg);
    });
    this.unsubscribeWorkerExit = this.worker.onExit?.(() => this.fileGate.endAllTurns());
  }

  async close(): Promise<void> {
    this.unsubscribeWorker();
    this.unsubscribeWorkerExit?.();
    await this.worker.close();
  }

  async getWorkspaceState(): Promise<DesktopWorkspaceState> {
    return this.store.getWorkspaceState();
  }

  async setWorkspaceDir(dir: string | null): Promise<DesktopWorkspaceState> {
    const state = await this.store.setWorkspaceDir(dir);
    await this.prewarm();
    return state;
  }

  /**
   * Starts the worker and creates a spare agent for the current workspace.
   * A new thread adopts the spare, so its first message skips the agent setup.
   */
  async prewarm(): Promise<void> {
    const state = await this.store.getWorkspaceState();
    const credential = await this.chatCredential();
    if (credential?.error) return;
    this.worker.send({
      type: 'prewarm',
      workspaceDir: state.workspaceDir,
      model: PREWARM_MODEL,
      credential,
    });
  }

  private async chatCredential(): Promise<ChatCredential | undefined> {
    if (!this.chatToken) return undefined;
    try {
      const apiKey = await this.chatToken();
      return apiKey ? { apiKey } : undefined;
    } catch (error) {
      return { error: error instanceof Error ? error.message : 'Apex could not start your chat.' };
    }
  }

  /** Tells running agents to read the team rules again before their next turn. */
  reloadRules(): void {
    this.worker.send({ type: 'reload-rules' });
  }

  async getCursorAuthStatus(): Promise<DesktopCursorAuthStatus> {
    const credential = await this.chatCredential();
    if (credential) return { authenticated: !credential.error, source: 'apex' };
    const requestId = randomUUID();
    const res = await this.requestWorker(requestId, {
      type: 'check-auth',
      requestId,
    });
    if (res.type === 'auth-status') {
      return res.status;
    }
    return { authenticated: false, source: 'none' };
  }

  async signInCursor(): Promise<DesktopCursorAuthStatus> {
    const requestId = randomUUID();
    const res = await this.requestWorker(
      requestId,
      { type: 'sign-in', requestId },
      180_000,
    );
    if (res.type === 'auth-status') {
      return res.status;
    }
    return { authenticated: false, source: 'none' };
  }

  async startThread(
    req: DesktopStartChatRequest,
  ): Promise<{ threadId: string; thread: DesktopChatThread }> {
    const created = await this.store.createThread({
      kickoff: req.kickoff,
      workspaceDir: req.workspaceDir,
    });
    return { threadId: created.id, thread: created };
  }

  async getThread(threadId: string): Promise<DesktopChatThread | null> {
    return this.store.getThread(threadId);
  }

  async listThreads(
    query?: DesktopListThreadsQuery,
  ): Promise<DesktopChatThreadSummary[]> {
    return this.store.listThreads(query);
  }

  async deleteThread(threadId: string): Promise<{ ok: boolean }> {
    const active = await this.store.getThread(threadId);
    if (active?.status === 'running') {
      this.worker.send({
        type: 'cancel-turn',
        requestId: randomUUID(),
        threadId,
      });
    }
    this.activePhases.delete(threadId);
    this.lastFailedTurns.delete(threadId);
    const ok = await this.store.deleteThread(threadId);
    return { ok };
  }

  async flagThread(
    threadId: string,
    flagged: boolean,
  ): Promise<{ flagged: boolean; flaggedAt: string | null }> {
    return this.store.flagThread(threadId, flagged);
  }

  private buildThreadState(thread: StoredHomeChatThread): DesktopHarnessThreadState {
    const phase =
      thread.status === 'running'
        ? (this.activePhases.get(thread.id) ?? 'thinking')
        : 'idle';
    return {
      threadStatus: thread.status,
      activeRunId: thread.activeRunId ?? null,
      phase,
      harnessArea: 'agent-home',
      pendingCommands: [],
      latestSummary: thread.latestSummary ?? null,
      canWrite: true,
    };
  }

  async getSnapshot(threadId: string): Promise<DesktopHarnessSnapshot | null> {
    const thread = await this.store.getThread(threadId);
    if (!thread) return null;
    const state = this.buildThreadState(thread);
    return {
      messages: thread.messages,
      state,
      latestSummary: thread.latestSummary ?? null,
      canWrite: true,
    };
  }

  async emitInitialStateFrame(threadId: string): Promise<void> {
    const thread = await this.store.getThread(threadId);
    if (!thread) return;
    this.broadcastFrame(threadId, {
      type: 'state',
      state: this.buildThreadState(thread),
    });
  }

  /**
   * Commands that start agent work first wait for a running project file
   * update, so the agent does not read files while they change.
   */
  async handleCommand(
    threadId: string,
    body: DesktopHarnessCommandBody,
  ): Promise<DesktopHarnessReceipt> {
    const runId = randomUUID();
    const startsTurn =
      body.kind === 'send' || body.kind === 'summarize' || body.kind === 'retry';
    if (!startsTurn) return this.runCommand(threadId, body, runId);

    if (this.startingThreads.has(threadId)) {
      return {
        commandId: body.commandId,
        kind: body.kind,
        status: 'rejected',
        reason: 'run_already_active',
        updatedAt: new Date().toISOString(),
      };
    }
    this.startingThreads.add(threadId);
    let accepted = false;
    try {
      await this.fileGate.beginTurn(runId);
      const receipt = await this.runCommand(threadId, body, runId);
      accepted = receipt.status === 'accepted';
      return receipt;
    } finally {
      this.startingThreads.delete(threadId);
      // An accepted turn ends when the worker reports it. See handleWorkerMessage.
      if (!accepted) this.fileGate.endTurn(runId);
    }
  }

  private async runCommand(
    threadId: string,
    body: DesktopHarnessCommandBody,
    runId: string,
  ): Promise<DesktopHarnessReceipt> {
    const now = new Date().toISOString();
    const thread = await this.store.getThread(threadId);
    if (!thread) {
      return {
        commandId: body.commandId,
        kind: body.kind,
        status: 'rejected',
        reason: 'thread_not_found',
        updatedAt: now,
      };
    }

    switch (body.kind) {
      case 'send': {
        if (thread.status === 'running') {
          return {
            commandId: body.commandId,
            kind: 'send',
            status: 'rejected',
            reason: 'run_already_active',
            updatedAt: now,
          };
        }
        const model = body.model?.trim() || thread.kickoff.model || 'composer-2.5';
        const userMessage = {
          id: randomUUID(),
          role: 'user' as const,
          text: body.text,
          ts: now,
          commandId: body.commandId,
          ...(body.attachments?.length
            ? {
                attachments: body.attachments.map((a) => ({
                  id: a.id,
                  name: a.name,
                  type: a.type,
                  size: a.size,
                })),
              }
            : {}),
        };
        await this.store.appendMessage(threadId, userMessage);
        const updated = await this.store.updateThread(threadId, {
          status: 'running',
          activeRunId: runId,
          lastError: null,
          model,
        });
        this.activePhases.set(threadId, 'starting');
        this.lastFailedTurns.set(threadId, {
          runId,
          prompt: body.text,
          model,
          attachments: body.attachments,
        });

        const receipt: DesktopHarnessReceipt = {
          commandId: body.commandId,
          kind: 'send',
          status: 'accepted',
          runId,
          updatedAt: now,
        };
        this.broadcastFrame(threadId, { type: 'receipt', receipt });
        this.broadcastFrame(threadId, {
          type: 'event',
          id: randomUUID(),
          data: {
            type: 'message',
            message: userMessage,
            runId,
            eventTimestamp: now,
          },
        });
        this.broadcastFrame(threadId, {
          type: 'state',
          state: this.buildThreadState(updated),
        });

        this.worker.send({
          type: 'run-turn',
          requestId: randomUUID(),
          threadId,
          runId,
          prompt: body.text,
          model,
          workspaceDir: updated.workspaceDir,
          resumeAgentId: updated.cursorAgentId ?? null,
          attachments: body.attachments,
          credential: await this.chatCredential(),
        });
        return receipt;
      }

      case 'steer': {
        if (thread.status !== 'running') {
          const receipt: DesktopHarnessReceipt = {
            commandId: body.commandId,
            kind: 'steer',
            status: 'rejected',
            reason: 'no_active_run',
            updatedAt: now,
          };
          this.broadcastFrame(threadId, { type: 'receipt', receipt });
          return receipt;
        }
        const requestId = randomUUID();
        const res = await this.requestWorker(requestId, {
          type: 'steer-turn',
          requestId,
          threadId,
          text: body.text,
        });
        const applied = res.type === 'steer-result' && res.applied;
        if (applied) {
          const steerMsg = {
            id: randomUUID(),
            role: 'user' as const,
            text: body.text,
            ts: now,
            commandId: body.commandId,
          };
          await this.store.appendMessage(threadId, steerMsg);
          this.broadcastFrame(threadId, {
            type: 'event',
            id: randomUUID(),
            data: {
              type: 'message',
              message: steerMsg,
              runId: thread.activeRunId,
              eventTimestamp: now,
            },
          });
        }
        const receipt: DesktopHarnessReceipt = {
          commandId: body.commandId,
          kind: 'steer',
          status: applied ? 'applied' : 'rejected',
          ...(applied ? {} : { reason: 'no_active_run' }),
          updatedAt: now,
        };
        this.broadcastFrame(threadId, { type: 'receipt', receipt });
        return receipt;
      }

      case 'cancel': {
        if (thread.status !== 'running') {
          const receipt: DesktopHarnessReceipt = {
            commandId: body.commandId,
            kind: 'cancel',
            status: 'applied',
            updatedAt: now,
          };
          this.broadcastFrame(threadId, { type: 'receipt', receipt });
          return receipt;
        }
        const requestId = randomUUID();
        await this.requestWorker(requestId, {
          type: 'cancel-turn',
          requestId,
          threadId,
        });
        const receipt: DesktopHarnessReceipt = {
          commandId: body.commandId,
          kind: 'cancel',
          status: 'applied',
          updatedAt: now,
        };
        this.broadcastFrame(threadId, { type: 'receipt', receipt });
        return receipt;
      }

      case 'summarize': {
        if (thread.status === 'running') {
          return {
            commandId: body.commandId,
            kind: 'summarize',
            status: 'rejected',
            reason: 'run_already_active',
            updatedAt: now,
          };
        }
        const updated = await this.store.updateThread(threadId, {
          status: 'running',
          activeRunId: runId,
        });
        this.activePhases.set(threadId, 'summarizing');
        const receipt: DesktopHarnessReceipt = {
          commandId: body.commandId,
          kind: 'summarize',
          status: 'accepted',
          runId,
          updatedAt: now,
        };
        this.broadcastFrame(threadId, { type: 'receipt', receipt });
        this.broadcastFrame(threadId, {
          type: 'state',
          state: this.buildThreadState(updated),
        });
        this.worker.send({
          type: 'summarize-thread',
          requestId: randomUUID(),
          threadId,
          runId,
          model: updated.kickoff.model || 'composer-2.5',
          workspaceDir: updated.workspaceDir,
          resumeAgentId: updated.cursorAgentId ?? null,
          credential: await this.chatCredential(),
        });
        return receipt;
      }

      case 'retry': {
        const failed = this.lastFailedTurns.get(threadId);
        if (!failed || thread.status === 'running') {
          return {
            commandId: body.commandId,
            kind: 'retry',
            status: 'rejected',
            reason: 'run_not_retryable',
            updatedAt: now,
          };
        }
        const updated = await this.store.updateThread(threadId, {
          status: 'running',
          activeRunId: runId,
          lastError: null,
        });
        this.activePhases.set(threadId, 'starting');
        this.lastFailedTurns.set(threadId, { ...failed, runId });

        const receipt: DesktopHarnessReceipt = {
          commandId: body.commandId,
          kind: 'retry',
          status: 'accepted',
          runId,
          updatedAt: now,
        };
        this.broadcastFrame(threadId, { type: 'receipt', receipt });
        this.broadcastFrame(threadId, {
          type: 'state',
          state: this.buildThreadState(updated),
        });
        this.worker.send({
          type: 'run-turn',
          requestId: randomUUID(),
          threadId,
          runId,
          prompt: failed.prompt,
          model: failed.model,
          workspaceDir: updated.workspaceDir,
          resumeAgentId: updated.cursorAgentId ?? null,
          attachments: failed.attachments,
          credential: await this.chatCredential(),
        });
        return receipt;
      }
    }
  }

  private requestWorker(
    requestId: string,
    msg: WorkerInboundMessage,
    timeoutMs = 10_000,
  ): Promise<WorkerOutboundMessage> {
    return new Promise<WorkerOutboundMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingWorkerRequests.delete(requestId);
        reject(new Error(`Local agent worker request timed out (${msg.type})`));
      }, timeoutMs);
      this.pendingWorkerRequests.set(requestId, (response) => {
        clearTimeout(timer);
        resolve(response);
      });
      this.worker.send(msg);
    });
  }

  private async handleWorkerMessage(msg: WorkerOutboundMessage): Promise<void> {
    if (
      msg.type === 'turn-completed' ||
      msg.type === 'turn-cancelled' ||
      msg.type === 'turn-failed' ||
      msg.type === 'summary-completed'
    ) {
      this.fileGate.endTurn(msg.runId);
    }
    if ('requestId' in msg && this.pendingWorkerRequests.has(msg.requestId)) {
      const resolver = this.pendingWorkerRequests.get(msg.requestId)!;
      this.pendingWorkerRequests.delete(msg.requestId);
      resolver(msg);
    }

    switch (msg.type) {
      case 'stream-event': {
        const evType = msg.event.type;
        if (evType === 'thinking') {
          this.activePhases.set(msg.threadId, 'thinking');
        } else if (evType === 'tool_call' || evType === 'tool_status') {
          this.activePhases.set(msg.threadId, 'tool');
        } else if (evType === 'token') {
          this.activePhases.set(msg.threadId, 'answering');
        }
        this.broadcastFrame(msg.threadId, {
          type: 'event',
          id: msg.eventId,
          data: msg.event,
        });
        break;
      }

      case 'turn-completed': {
        this.activePhases.delete(msg.threadId);
        this.lastFailedTurns.delete(msg.threadId);
        if (msg.assistantMessage) {
          await this.store.appendMessage(msg.threadId, msg.assistantMessage);
        }
        const updated = await this.store.updateThread(msg.threadId, {
          status: 'idle',
          activeRunId: null,
          cursorAgentId: msg.cursorAgentId,
          lastError: null,
        });
        this.broadcastFrame(msg.threadId, {
          type: 'state',
          state: this.buildThreadState(updated),
        });
        break;
      }

      case 'turn-cancelled': {
        this.activePhases.delete(msg.threadId);
        const updated = await this.store.updateThread(msg.threadId, {
          status: 'idle',
          activeRunId: null,
          cursorAgentId: msg.cursorAgentId,
        });
        this.broadcastFrame(msg.threadId, {
          type: 'state',
          state: this.buildThreadState(updated),
        });
        break;
      }

      case 'turn-failed': {
        this.activePhases.delete(msg.threadId);
        const updated = await this.store.updateThread(msg.threadId, {
          status: 'error',
          activeRunId: null,
          cursorAgentId: msg.cursorAgentId,
          lastError: msg.errorMessage,
        });
        this.broadcastFrame(msg.threadId, {
          type: 'state',
          state: this.buildThreadState(updated),
        });
        break;
      }

      case 'summary-completed': {
        this.activePhases.delete(msg.threadId);
        const marker = {
          id: randomUUID(),
          source: 'user' as const,
          fallback: msg.fallback,
          createdAt: new Date().toISOString(),
        };
        const updated = await this.store.updateThread(msg.threadId, {
          status: 'idle',
          activeRunId: null,
          cursorAgentId: msg.cursorAgentId,
          latestSummary: marker,
        });
        this.broadcastFrame(msg.threadId, {
          type: 'state',
          state: this.buildThreadState(updated),
        });
        break;
      }
    }
  }
}
