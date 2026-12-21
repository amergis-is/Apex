import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import type {
  DesktopAgentActivityItem,
  DesktopChatAttachment,
  DesktopChatMessage,
  DesktopCursorAuthStatus,
} from '../../../shared/homeChat';
import type {
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from './agentWorkerProtocol';

interface SdkAssistantBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
}

interface SdkRun {
  readonly id: string;
  readonly agentId: string;
  supports(op: string): boolean;
  stream(): AsyncIterable<Record<string, unknown>>;
  wait(): Promise<{
    id: string;
    status: 'finished' | 'error' | 'cancelled';
    result?: string;
    error?: { message: string; code?: string };
  }>;
  cancel(): Promise<void>;
  steer?(text: string): Promise<unknown>;
}

interface SdkAgent {
  readonly agentId: string;
  send(
    prompt: string | { text: string; images?: Array<{ data: string; mimeType: string }> },
    options?: Record<string, unknown>,
  ): Promise<SdkRun>;
  summarize(): Promise<SdkRun>;
  [Symbol.asyncDispose](): Promise<void>;
}

interface CursorSdkModule {
  Agent: {
    create(options: Record<string, unknown>): Promise<SdkAgent>;
    resume(agentId: string, options: Record<string, unknown>): Promise<SdkAgent>;
  };
  Cursor: {
    auth: {
      status(): Promise<{ status: string }>;
      login(options?: {
        openBrowser?: boolean | ((url: string) => Promise<void> | void);
        onLoginUrl?: (url: string) => void;
      }): Promise<unknown>;
    };
    models: {
      list(): Promise<Array<{ id: string; displayName?: string }>>;
    };
  };
}

let cachedSdk: CursorSdkModule | null = null;

function loadCursorSdk(): CursorSdkModule {
  if (!cachedSdk) {
    // Loaded dynamically from the workspace node_modules inside the child Node worker.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    // TEMP-TIMING: remove after latency test.
    const tRequire = performance.now();
    cachedSdk = require('@cursor/sdk') as CursorSdkModule;
    console.log(`[timing worker] sdk-require +${Math.round(performance.now() - tRequire)}ms`);
  }
  return cachedSdk;
}

// TEMP-TIMING: remove after latency test.
function timingLog(runId: string, stage: string, t0: number): void {
  console.log(`[timing worker] run=${runId.slice(0, 8)} ${stage} +${Math.round(performance.now() - t0)}ms`);
}

function sendOut(msg: WorkerOutboundMessage): void {
  const parentPort = (process as NodeJS.Process & { parentPort?: { postMessage(m: unknown): void } })
    .parentPort;
  if (parentPort) {
    parentPort.postMessage(msg);
    return;
  }
  if (typeof process.send === 'function') {
    process.send(msg);
  }
}

interface WarmAgentEntry {
  agent: SdkAgent;
  workspaceDir: string;
  model: string;
}

const warmAgents = new Map<string, WarmAgentEntry>();
const activeRuns = new Map<
  string,
  { run: SdkRun; runId: string; cancelled: boolean }
>();

function readApiKeyFromEnv(): string | undefined {
  const trimmed = process.env.CURSOR_API_KEY?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

async function resolveCursorAuthStatus(): Promise<DesktopCursorAuthStatus> {
  if (readApiKeyFromEnv()) {
    return { authenticated: true, source: 'api-key' };
  }
  try {
    const sdk = loadCursorSdk();
    const res = await sdk.Cursor.auth.status();
    if (res && res.status && res.status !== 'logged-out') {
      return { authenticated: true, source: 'cursor-login' };
    }
  } catch {
    // Ignore status probe error and report unauthenticated.
  }
  return { authenticated: false, source: 'none' };
}

function buildPromptPayload(
  text: string,
  attachments?: DesktopChatAttachment[],
): string | { text: string; images: Array<{ data: string; mimeType: string }> } {
  if (!attachments || attachments.length === 0) {
    return text;
  }
  const images: Array<{ data: string; mimeType: string }> = [];
  const textBlocks: string[] = [];

  for (const att of attachments) {
    if (att.encoding === 'base64' && att.type.startsWith('image/')) {
      images.push({ data: att.content, mimeType: att.type });
    } else if (att.encoding !== 'base64') {
      textBlocks.push(`\n\n--- Attachment: ${att.name} ---\n${att.content}`);
    }
  }

  const combinedText = text + textBlocks.join('');
  if (images.length > 0) {
    return { text: combinedText, images };
  }
  return combinedText;
}

function extractToolTarget(args: unknown): string | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
  const rec = args as Record<string, unknown>;
  for (const key of ['path', 'file_path', 'target_file', 'command', 'pattern', 'query']) {
    const val = rec[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim().slice(0, 120);
    }
  }
  return null;
}

interface SpareAgent {
  workspaceDir: string;
  model: string;
  agent: Promise<SdkAgent>;
}

// One agent created before any thread asks for it. A new thread adopts it when
// the workspace and model match. Avoids the agent setup on the first message.
let spareAgent: SpareAgent | null = null;

function buildAgentOptions(workspaceDir: string, model: string): Record<string, unknown> {
  const apiKey = readApiKeyFromEnv();
  return {
    model: { id: model || 'composer-2.5' },
    ...(apiKey ? { apiKey } : {}),
    local: {
      cwd: workspaceDir,
      settingSources: [],
    },
  };
}

async function acquireAgentForTurn(input: {
  threadId: string;
  model: string;
  workspaceDir: string;
  resumeAgentId: string | null;
}): Promise<SdkAgent> {
  await fs.mkdir(input.workspaceDir, { recursive: true });

  const existing = warmAgents.get(input.threadId);
  if (
    existing &&
    existing.workspaceDir === input.workspaceDir &&
    existing.model === input.model
  ) {
    console.log('[timing worker] agent-path=warm'); // TEMP-TIMING
    return existing.agent;
  }
  if (existing) {
    warmAgents.delete(input.threadId);
    await existing.agent[Symbol.asyncDispose]().catch(() => {});
  }

  const sdk = loadCursorSdk();
  const agentOptions = buildAgentOptions(input.workspaceDir, input.model);

  if (input.resumeAgentId) {
    try {
      const resumed = await sdk.Agent.resume(input.resumeAgentId, agentOptions);
      warmAgents.set(input.threadId, {
        agent: resumed,
        workspaceDir: input.workspaceDir,
        model: input.model,
      });
      console.log('[timing worker] agent-path=resumed'); // TEMP-TIMING
      return resumed;
    } catch {
      // Fall back to creating a fresh local agent when prior ID is missing or incompatible.
    }
  }

  if (
    !input.resumeAgentId &&
    spareAgent &&
    spareAgent.workspaceDir === input.workspaceDir &&
    spareAgent.model === input.model
  ) {
    const spare = spareAgent;
    spareAgent = null;
    try {
      // Waits for the prewarm to finish if it is still running.
      const adopted = await spare.agent;
      warmAgents.set(input.threadId, {
        agent: adopted,
        workspaceDir: input.workspaceDir,
        model: input.model,
      });
      console.log('[timing worker] agent-path=prewarmed'); // TEMP-TIMING
      return adopted;
    } catch {
      // Prewarm failed. Fall through and create an agent for this thread.
    }
  }

  const created = await sdk.Agent.create(agentOptions);
  warmAgents.set(input.threadId, {
    agent: created,
    workspaceDir: input.workspaceDir,
    model: input.model,
  });
  console.log('[timing worker] agent-path=created'); // TEMP-TIMING
  return created;
}

function emitStream(threadId: string, runId: string, event: Record<string, unknown>): void {
  sendOut({
    type: 'stream-event',
    threadId,
    runId,
    eventId: randomUUID(),
    event: {
      ...event,
      runId,
      eventTimestamp: new Date().toISOString(),
    },
  });
}

async function handleRunTurn(msg: Extract<WorkerInboundMessage, { type: 'run-turn' }>): Promise<void> {
  const { requestId, threadId, runId, prompt, model, workspaceDir, resumeAgentId, attachments } =
    msg;
  // TEMP-TIMING: remove after latency test.
  const t0 = performance.now();
  const mark = (stage: string) => timingLog(runId, stage, t0);
  mark('turn-received');

  let agent: SdkAgent | null = null;
  let thinkingSeq = 0;
  let textBuffer = '';
  const activity: DesktopAgentActivityItem[] = [];
  let thinkingText = '';
  const toolStarts = new Map<string, number>(); // TEMP-TIMING
  let toolCount = 0; // TEMP-TIMING

  emitStream(threadId, runId, {
    type: 'phase',
    phase: 'setup',
    status: 'running',
    detail: 'Starting…',
  });

  try {
    const auth = await resolveCursorAuthStatus();
    mark('auth-checked'); // TEMP-TIMING
    if (!auth.authenticated) {
      throw new Error(
        'Cursor is not signed in on this machine. Click "Sign in to Cursor" or set CURSOR_API_KEY.',
      );
    }

    agent = await acquireAgentForTurn({
      threadId,
      model,
      workspaceDir,
      resumeAgentId,
    });
    mark('agent-ready'); // TEMP-TIMING

    emitStream(threadId, runId, {
      type: 'phase',
      phase: 'analysis',
      status: 'running',
      detail: 'Thinking…',
    });

    const payload = buildPromptPayload(prompt, attachments);
    const run = await agent.send(payload, {
      model: { id: model || 'composer-2.5' },
      idempotencyKey: runId,
    });
    mark('send-accepted'); // TEMP-TIMING
    const runState = { run, runId, cancelled: false };
    activeRuns.set(threadId, runState);

    try {
      if (run.supports('stream')) {
        let seenFirstEvent = false; // TEMP-TIMING
        let seenFirstToken = false; // TEMP-TIMING
        for await (const rawEvent of run.stream()) {
          if (!seenFirstEvent) { seenFirstEvent = true; mark('first-stream-event'); } // TEMP-TIMING
          if (runState.cancelled) break;
          const evType = typeof rawEvent.type === 'string' ? rawEvent.type : '';

          if (evType === 'thinking') {
            const piece = typeof rawEvent.text === 'string' ? rawEvent.text : '';
            if (piece.length > 0) {
              thinkingSeq += 1;
              thinkingText += piece;
              emitStream(threadId, runId, {
                type: 'thinking',
                text: piece,
                seq: thinkingSeq,
              });
            }
          } else if (evType === 'assistant') {
            const messageObj = rawEvent.message as { content?: SdkAssistantBlock[] } | undefined;
            const blocks = Array.isArray(messageObj?.content) ? messageObj!.content : [];
            for (const block of blocks) {
              if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 0) {
                textBuffer += block.text;
                if (!seenFirstToken) { seenFirstToken = true; mark('first-token'); } // TEMP-TIMING
                emitStream(threadId, runId, {
                  type: 'token',
                  text: block.text,
                });
              } else if (block.type === 'tool_use' && typeof block.name === 'string') {
                mark(`tool-use-block name=${block.name}`); // TEMP-TIMING
                if (thinkingText.trim()) {
                  activity.push({
                    id: randomUUID(),
                    kind: 'thinking',
                    text: thinkingText.trim(),
                    status: 'completed',
                  });
                  thinkingText = '';
                }
                emitStream(threadId, runId, {
                  type: 'tool_call',
                  toolName: block.name,
                  input: block.input ?? {},
                });
              }
            }
          } else if (evType === 'tool_call') {
            const name = typeof rawEvent.name === 'string' ? rawEvent.name : 'tool';
            const callId = typeof rawEvent.call_id === 'string' ? rawEvent.call_id : randomUUID();
            const rawStatus = rawEvent.status;
            const status: 'running' | 'completed' | 'error' =
              rawStatus === 'completed' || rawStatus === 'error' ? rawStatus : 'running';
            const target = extractToolTarget(rawEvent.args);
            // TEMP-TIMING: time each tool from start to finish.
            if (status === 'running' && !toolStarts.has(callId)) {
              toolStarts.set(callId, performance.now());
              toolCount += 1;
              mark(`tool-start name=${name} target=${target ?? '-'}`);
            } else if (status !== 'running' && toolStarts.has(callId)) {
              const dur = Math.round(performance.now() - toolStarts.get(callId)!);
              toolStarts.delete(callId);
              mark(`tool-done name=${name} dur=${dur}ms`);
            }
            const resultSummary =
              typeof rawEvent.result === 'string'
                ? rawEvent.result.slice(0, 200)
                : undefined;

            const existingIdx = activity.findIndex(
              (a) => a.kind === 'tool' && a.id === callId,
            );
            const item: DesktopAgentActivityItem = {
              id: callId,
              kind: 'tool',
              toolName: name,
              status,
              target,
              result: resultSummary,
            };
            if (existingIdx >= 0) {
              activity[existingIdx] = item;
            } else {
              activity.push(item);
            }

            emitStream(threadId, runId, {
              type: 'tool_status',
              toolName: name,
              callId,
              status,
              args: rawEvent.args,
              result: resultSummary,
            });
          } else if (evType === 'summary') {
            const fallback = rawEvent.fallback === true;
            const rawStatus = rawEvent.status;
            const status: 'running' | 'completed' | 'error' | 'fallback' =
              rawStatus === 'error'
                ? 'error'
                : rawStatus === 'completed' || rawStatus === 'fallback'
                  ? fallback
                    ? 'fallback'
                    : 'completed'
                  : 'running';
            emitStream(threadId, runId, {
              type: 'summary',
              status,
            });
          }
        }
      }

      const waitResult = await run.wait();
      mark(`run-finished tools=${toolCount}`); // TEMP-TIMING

      if (thinkingText.trim()) {
        activity.unshift({
          id: randomUUID(),
          kind: 'thinking',
          text: thinkingText.trim(),
          status: 'completed',
        });
        thinkingText = '';
      }

      if (runState.cancelled || waitResult.status === 'cancelled') {
        emitStream(threadId, runId, {
          type: 'done',
          semanticStatus: 'cancelled',
        });
        sendOut({
          type: 'turn-cancelled',
          requestId,
          threadId,
          runId,
          cursorAgentId: agent.agentId ?? null,
        });
        return;
      }

      if (waitResult.status === 'error') {
        const errMsg = waitResult.error?.message || 'Local agent run failed.';
        emitStream(threadId, runId, {
          type: 'error',
          error: errMsg,
        });
        emitStream(threadId, runId, {
          type: 'done',
          semanticStatus: 'failed',
        });
        sendOut({
          type: 'turn-failed',
          requestId,
          threadId,
          runId,
          cursorAgentId: agent.agentId ?? null,
          errorMessage: errMsg,
        });
        return;
      }

      const finalText = textBuffer.trim() || waitResult.result?.trim() || '';
      const assistantMessage: DesktopChatMessage | null = finalText
        ? {
            id: randomUUID(),
            role: 'agent',
            text: finalText,
            ts: new Date().toISOString(),
            ...(activity.length > 0 ? { activity } : {}),
          }
        : null;

      if (assistantMessage) {
        emitStream(threadId, runId, {
          type: 'message',
          message: assistantMessage,
        });
      }
      emitStream(threadId, runId, {
        type: 'done',
        semanticStatus: 'completed',
      });

      mark('turn-completed-sent'); // TEMP-TIMING
      sendOut({
        type: 'turn-completed',
        requestId,
        threadId,
        runId,
        cursorAgentId: agent.agentId ?? null,
        assistantMessage,
        activity,
      });
    } finally {
      activeRuns.delete(threadId);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to run local Cursor agent';
    emitStream(threadId, runId, {
      type: 'error',
      error: message,
    });
    emitStream(threadId, runId, {
      type: 'done',
      semanticStatus: 'failed',
    });
    sendOut({
      type: 'turn-failed',
      requestId,
      threadId,
      runId,
      cursorAgentId: agent?.agentId ?? resumeAgentId ?? null,
      errorMessage: message,
    });
  }
}

async function handleSummarize(
  msg: Extract<WorkerInboundMessage, { type: 'summarize-thread' }>,
): Promise<void> {
  const { requestId, threadId, runId, model, workspaceDir, resumeAgentId } = msg;
  try {
    const agent = await acquireAgentForTurn({
      threadId,
      model,
      workspaceDir,
      resumeAgentId,
    });
    emitStream(threadId, runId, { type: 'summary', status: 'running' });
    const run = await agent.summarize();
    let fallback = false;
    if (run.supports('stream')) {
      for await (const ev of run.stream()) {
        if (ev.type === 'summary' && ev.fallback === true) {
          fallback = true;
        }
      }
    }
    const result = await run.wait();
    if (result.status === 'error') {
      emitStream(threadId, runId, { type: 'summary', status: 'error' });
      sendOut({
        type: 'turn-failed',
        requestId,
        threadId,
        runId,
        cursorAgentId: agent.agentId ?? null,
        errorMessage: result.error?.message || 'Summarization failed',
      });
      return;
    }
    emitStream(threadId, runId, {
      type: 'summary',
      status: fallback ? 'fallback' : 'completed',
    });
    sendOut({
      type: 'summary-completed',
      requestId,
      threadId,
      runId,
      cursorAgentId: agent.agentId ?? null,
      fallback,
    });
  } catch (error) {
    emitStream(threadId, runId, { type: 'summary', status: 'error' });
    sendOut({
      type: 'turn-failed',
      requestId,
      threadId,
      runId,
      cursorAgentId: resumeAgentId,
      errorMessage: error instanceof Error ? error.message : 'Summarization failed',
    });
  }
}

async function handleSteer(
  msg: Extract<WorkerInboundMessage, { type: 'steer-turn' }>,
): Promise<void> {
  const active = activeRuns.get(msg.threadId);
  if (!active || !active.run.steer) {
    sendOut({
      type: 'steer-result',
      requestId: msg.requestId,
      applied: false,
      reason: 'no-active-run',
    });
    return;
  }
  try {
    await active.run.steer(msg.text);
    sendOut({
      type: 'steer-result',
      requestId: msg.requestId,
      applied: true,
    });
  } catch (error) {
    sendOut({
      type: 'steer-result',
      requestId: msg.requestId,
      applied: false,
      reason: error instanceof Error ? error.message : 'steer-failed',
    });
  }
}

async function handleCancel(
  msg: Extract<WorkerInboundMessage, { type: 'cancel-turn' }>,
): Promise<void> {
  const active = activeRuns.get(msg.threadId);
  if (!active) {
    sendOut({
      type: 'cancel-result',
      requestId: msg.requestId,
      cancelled: false,
    });
    return;
  }
  active.cancelled = true;
  try {
    if (active.run.supports('cancel')) {
      await active.run.cancel();
    }
  } catch {
    // Best-effort cancel.
  }
  sendOut({
    type: 'cancel-result',
    requestId: msg.requestId,
    cancelled: true,
  });
}

async function handleSignIn(
  msg: Extract<WorkerInboundMessage, { type: 'sign-in' }>,
): Promise<void> {
  try {
    const sdk = loadCursorSdk();
    await sdk.Cursor.auth.login({
      openBrowser: (url: string) => {
        sendOut({ type: 'open-external', url });
      },
    });
  } catch {
    // Status re-check below reports final auth state.
  }
  const status = await resolveCursorAuthStatus();
  sendOut({
    type: 'auth-status',
    requestId: msg.requestId,
    status,
  });
}

async function handleListModels(requestId: string): Promise<void> {
  try {
    const sdk = loadCursorSdk();
    const models = await sdk.Cursor.models.list();
    sendOut({
      type: 'models-list',
      requestId,
      models: (models ?? []).map((m) => ({ id: m.id, displayName: m.displayName ?? m.id })),
    });
  } catch (error) {
    sendOut({
      type: 'models-list',
      requestId,
      models: [],
      errorMessage: error instanceof Error ? error.message : 'Failed to list models',
    });
  }
}

function handlePrewarm(msg: Extract<WorkerInboundMessage, { type: 'prewarm' }>): void {
  const model = msg.model || 'composer-2.5';
  if (spareAgent && spareAgent.workspaceDir === msg.workspaceDir && spareAgent.model === model) {
    return;
  }
  const previous = spareAgent;
  spareAgent = null;
  if (previous) {
    previous.agent.then((a) => a[Symbol.asyncDispose]()).catch(() => {});
  }

  const agentPromise: Promise<SdkAgent> = (async () => {
    const auth = await resolveCursorAuthStatus();
    if (!auth.authenticated) {
      throw new Error('Prewarm skipped: Cursor is not signed in.');
    }
    await fs.mkdir(msg.workspaceDir, { recursive: true });
    const sdk = loadCursorSdk();
    return sdk.Agent.create(buildAgentOptions(msg.workspaceDir, model));
  })();
  // Failures are handled where the agent is adopted. This stops an unhandled rejection.
  agentPromise.catch(() => {
    if (spareAgent?.agent === agentPromise) spareAgent = null;
  });
  spareAgent = { workspaceDir: msg.workspaceDir, model, agent: agentPromise };
  console.log(`[timing worker] prewarm-started model=${model}`); // TEMP-TIMING
}

async function handleShutdown(requestId: string): Promise<void> {
  const entries = [...warmAgents.values()];
  warmAgents.clear();
  await Promise.all(entries.map((e) => e.agent[Symbol.asyncDispose]().catch(() => {})));
  const spare = spareAgent;
  spareAgent = null;
  if (spare) {
    await spare.agent.then((a) => a[Symbol.asyncDispose]()).catch(() => {});
  }
  sendOut({ type: 'shutdown-ack', requestId });
  process.exit(0);
}

function onInbound(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const msg = raw as WorkerInboundMessage;
  switch (msg.type) {
    case 'run-turn':
      void handleRunTurn(msg);
      break;
    case 'steer-turn':
      void handleSteer(msg);
      break;
    case 'summarize-thread':
      void handleSummarize(msg);
      break;
    case 'cancel-turn':
      void handleCancel(msg);
      break;
    case 'check-auth':
      void resolveCursorAuthStatus().then((status) => {
        sendOut({ type: 'auth-status', requestId: msg.requestId, status });
      });
      break;
    case 'sign-in':
      void handleSignIn(msg);
      break;
    case 'list-models':
      void handleListModels(msg.requestId);
      break;
    case 'prewarm':
      handlePrewarm(msg);
      break;
    case 'shutdown':
      void handleShutdown(msg.requestId);
      break;
  }
}

const parentPort = (
  process as NodeJS.Process & {
    parentPort?: { on(event: 'message', listener: (e: { data: unknown }) => void): void };
  }
).parentPort;

if (parentPort) {
  parentPort.on('message', (event) => onInbound(event.data));
} else {
  process.on('message', (msg) => onInbound(msg));
}

sendOut({ type: 'ready' });
