import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from '../main/services/homeChat/agentWorkerProtocol';
import {
  LocalHomeChatService,
  type AgentWorkerTransport,
} from '../main/services/homeChat/localHomeChatService';
import { ChatFileGate } from '../main/services/chatFileGate';
import { LocalHomeChatStore } from '../main/services/homeChat/localHomeChatStore';

class FakeAgentWorker implements AgentWorkerTransport {
  readonly sent: WorkerInboundMessage[] = [];
  private readonly listeners = new Set<(msg: WorkerOutboundMessage) => void>();
  closed = false;

  send(msg: WorkerInboundMessage): void {
    this.sent.push(msg);
    if (msg.type === 'steer-turn') {
      this.emit({ type: 'steer-result', requestId: msg.requestId, applied: true });
    } else if (msg.type === 'cancel-turn') {
      this.emit({ type: 'cancel-result', requestId: msg.requestId, cancelled: true });
    } else if (msg.type === 'check-auth') {
      this.emit({
        type: 'auth-status',
        requestId: msg.requestId,
        status: { authenticated: true, source: 'api-key' },
      });
    }
  }

  emit(msg: WorkerOutboundMessage): void {
    for (const listener of this.listeners) {
      listener(msg);
    }
  }

  onMessage(listener: (msg: WorkerOutboundMessage) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async close(): Promise<void> {
    this.closed = true;
  }
}

describe('LocalHomeChatService', () => {
  let tmpDir: string;
  let store: LocalHomeChatStore;
  let worker: FakeAgentWorker;
  let frames: Array<{ threadId: string; frame: Record<string, unknown> }>;
  let service: LocalHomeChatService;
  let gate: ChatFileGate;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-desktop-homechat-'));
    store = new LocalHomeChatStore(
      path.join(tmpDir, 'threads.json'),
      path.join(tmpDir, 'scratch'),
    );
    worker = new FakeAgentWorker();
    frames = [];
    gate = new ChatFileGate();
    service = new LocalHomeChatService(
      store,
      worker,
      (threadId, frame) => {
        frames.push({ threadId, frame });
      },
      gate,
    );
  });

  afterEach(async () => {
    await service.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('creates a thread, dispatches a local turn to the worker, and persists streamed completion', async () => {
    const { threadId } = await service.startThread({
      kickoff: { project: 'Apex', repo: 'Apex', model: 'composer-2.5' },
    });

    const receipt = await service.handleCommand(threadId, {
      commandId: '11111111-1111-4111-8111-111111111111',
      kind: 'send',
      text: 'Hello local agent',
      model: 'composer-2.5',
    });

    expect(receipt.status).toBe('accepted');
    expect(worker.sent).toHaveLength(1);
    const turnReq = worker.sent[0];
    expect(turnReq.type).toBe('run-turn');
    if (turnReq.type !== 'run-turn') throw new Error('expected run-turn');
    expect(turnReq.prompt).toBe('Hello local agent');

    worker.emit({
      type: 'stream-event',
      threadId,
      runId: turnReq.runId,
      eventId: 'ev-1',
      event: { type: 'token', text: 'Hi from local Cursor!' },
    });

    worker.emit({
      type: 'turn-completed',
      requestId: turnReq.requestId,
      threadId,
      runId: turnReq.runId,
      cursorAgentId: 'local-agent-123',
      assistantMessage: {
        id: 'msg-agent-1',
        role: 'agent',
        text: 'Hi from local Cursor!',
        ts: new Date().toISOString(),
      },
      activity: [],
    });

    // Wait a tick for async persistence handler
    await new Promise((r) => setTimeout(r, 25));

    const saved = await service.getThread(threadId);
    expect(saved?.status).toBe('idle');
    expect(saved?.cursorAgentId).toBe('local-agent-123');
    expect(saved?.messages.map((m) => m.text)).toEqual([
      'Hello local agent',
      'Hi from local Cursor!',
    ]);
    expect(frames.some((f) => f.frame.type === 'event')).toBe(true);

    const list = await service.listThreads({ project: 'Apex' });
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('Hello local agent');
  });

  it('sends the Apex token with a turn, or the reason there is none', async () => {
    const chatToken = jest.fn<Promise<string | null>, []>(async () => 'short-token');
    const withToken = new LocalHomeChatService(store, worker, () => {}, gate, chatToken);
    const send = async () => {
      const { threadId } = await withToken.startThread({ kickoff: { project: 'Apex', repo: 'Apex' } });
      await withToken.handleCommand(threadId, {
        commandId: '22222222-2222-4222-8222-222222222222',
        kind: 'send',
        text: 'Hello',
      });
      return worker.sent[worker.sent.length - 1];
    };

    expect(await send()).toMatchObject({ credential: { apiKey: 'short-token' } });
    await expect(withToken.getCursorAuthStatus()).resolves.toEqual({
      authenticated: true,
      source: 'apex',
    });

    chatToken.mockRejectedValue(new Error('Join a team to use the chat.'));
    expect(await send()).toMatchObject({ credential: { error: 'Join a team to use the chat.' } });
  });

  it('keeps project file updates and chat turns apart', async () => {
    const { threadId } = await service.startThread({
      kickoff: { project: 'Apex', repo: 'Apex' },
    });
    const send = (commandId: string) =>
      service.handleCommand(threadId, { commandId, kind: 'send', text: 'Hello' });
    const signal = new AbortController().signal;

    let finishFiles: () => void = () => {};
    const fileStep = gate.runFileStep(
      () =>
        new Promise<void>((resolve) => {
          finishFiles = resolve;
        }),
      signal,
    );
    const firstSend = send('33333333-3333-4333-8333-333333333333');
    // A second send for the same thread cannot start a second turn during the wait.
    const secondSend = await send('44444444-4444-4444-8444-444444444444');
    expect(secondSend).toMatchObject({ status: 'rejected', reason: 'run_already_active' });
    expect(worker.sent).toHaveLength(0);

    finishFiles();
    await fileStep;
    expect((await firstSend).status).toBe('accepted');
    const turn = worker.sent[0];
    if (turn.type !== 'run-turn') throw new Error('expected run-turn');

    const moveFiles = jest.fn(async () => {});
    const nextFileStep = gate.runFileStep(moveFiles, signal);
    await new Promise((r) => setTimeout(r, 10));
    expect(moveFiles).not.toHaveBeenCalled();

    worker.emit({
      type: 'turn-cancelled',
      requestId: turn.requestId,
      threadId,
      runId: turn.runId,
      cursorAgentId: null,
    });
    await nextFileStep;
    expect(moveFiles).toHaveBeenCalledTimes(1);
    // Lets the service save the thread before the folder is removed.
    await new Promise((r) => setTimeout(r, 25));
  });

  it('supports flagging, searching, and deleting threads locally', async () => {
    const { threadId } = await service.startThread({
      kickoff: { project: 'Apex', repo: 'Apex' },
    });
    await service.handleCommand(threadId, {
      commandId: '22222222-2222-4222-8222-222222222222',
      kind: 'send',
      text: 'Investigate authentication timeout',
    });

    await service.flagThread(threadId, true);
    const searchHits = await service.listThreads({
      project: 'Apex',
      q: 'authentication',
      flaggedOnly: true,
    });
    expect(searchHits).toHaveLength(1);
    expect(searchHits[0].match?.snippet).toContain('authentication');

    await service.deleteThread(threadId);
    expect(await service.getThread(threadId)).toBeNull();
  });
});

describe('LocalHomeChatStore workspace folder', () => {
  it('falls back to the scratch folder after the saved folder is deleted', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-desktop-workspace-'));
    try {
      const store = new LocalHomeChatStore(path.join(dir, 'threads.json'), path.join(dir, 'scratch'));
      const picked = path.join(dir, 'picked');
      await fs.mkdir(picked);
      expect(await store.setWorkspaceDir(picked)).toEqual({
        workspaceDir: picked,
        isDefaultScratch: false,
      });

      await fs.rm(picked, { recursive: true });
      expect((await store.getWorkspaceState()).isDefaultScratch).toBe(true);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
