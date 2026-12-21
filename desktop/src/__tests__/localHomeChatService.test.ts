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

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'apex-desktop-homechat-'));
    store = new LocalHomeChatStore(
      path.join(tmpDir, 'threads.json'),
      path.join(tmpDir, 'scratch'),
    );
    worker = new FakeAgentWorker();
    frames = [];
    service = new LocalHomeChatService(store, worker, (threadId, frame) => {
      frames.push({ threadId, frame });
    });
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

  it('restarts the worker only when no turn is running', async () => {
    const { threadId } = await service.startThread({
      kickoff: { project: 'Apex', repo: 'Apex' },
    });
    await service.handleCommand(threadId, {
      commandId: '33333333-3333-4333-8333-333333333333',
      kind: 'send',
      text: 'Long running turn',
    });

    expect(await service.restartWorker()).toEqual({ ok: false, reason: 'run_active' });
    expect(worker.closed).toBe(false);

    const turnReq = worker.sent.find((m) => m.type === 'run-turn');
    if (!turnReq || turnReq.type !== 'run-turn') throw new Error('expected run-turn');
    worker.emit({
      type: 'turn-completed',
      requestId: turnReq.requestId,
      threadId,
      runId: turnReq.runId,
      cursorAgentId: null,
      assistantMessage: null,
      activity: [],
    });
    await new Promise((r) => setTimeout(r, 25));

    expect(await service.restartWorker()).toEqual({ ok: true });
    expect(worker.closed).toBe(true);
  });

  it('lists models from the worker and surfaces worker errors', async () => {
    const listPromise = service.listModels();
    const req = worker.sent.find((m) => m.type === 'list-models');
    if (!req || req.type !== 'list-models') throw new Error('expected list-models');
    worker.emit({
      type: 'models-list',
      requestId: req.requestId,
      models: [{ id: 'composer-2.5', displayName: 'Composer 2.5' }],
    });
    await expect(listPromise).resolves.toEqual([
      { id: 'composer-2.5', displayName: 'Composer 2.5' },
    ]);

    const failingPromise = service.listModels();
    const failingReq = worker.sent.filter((m) => m.type === 'list-models')[1];
    if (!failingReq || failingReq.type !== 'list-models') throw new Error('expected list-models');
    worker.emit({
      type: 'models-list',
      requestId: failingReq.requestId,
      models: [],
      errorMessage: 'rate limited',
    });
    await expect(failingPromise).rejects.toThrow('rate limited');
  });
});
