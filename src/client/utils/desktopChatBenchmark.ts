import type { ApexDesktopHomeChatBridge } from './desktopHomeChatBridge';

export type DesktopBenchmarkStatus =
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected'
  | 'timeout';

/** All times are milliseconds from the moment the renderer sends the command. */
export interface DesktopBenchmarkResult {
  model: string;
  turn: number;
  /** True when the worker process was restarted before this model's first turn. */
  freshWorker: boolean;
  prompt: string;
  receiptMs: number | null;
  agentReadyMs: number | null;
  firstThinkingMs: number | null;
  firstTokenMs: number | null;
  doneMs: number | null;
  status: DesktopBenchmarkStatus;
  error?: string;
}

export interface DesktopBenchmarkProgress {
  model: string;
  modelIndex: number;
  modelCount: number;
  turn: number;
  turnCount: number;
  step: 'restarting' | 'running';
}

export interface DesktopBenchmarkOptions {
  models: string[];
  prompts: string[];
  restartBeforeEachModel: boolean;
  signal: AbortSignal;
  turnTimeoutMs?: number;
  onProgress?: (progress: DesktopBenchmarkProgress) => void;
  onResult?: (result: DesktopBenchmarkResult) => void;
}

type TurnTimings = Pick<
  DesktopBenchmarkResult,
  'receiptMs' | 'agentReadyMs' | 'firstThinkingMs' | 'firstTokenMs' | 'doneMs' | 'status' | 'error'
>;

const DEFAULT_TURN_TIMEOUT_MS = 180_000;

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function runTimedTurn(
  bridge: ApexDesktopHomeChatBridge,
  threadId: string,
  model: string,
  prompt: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<TurnTimings> {
  const subscribe = bridge.subscribeHomeChatStream;
  const send = bridge.sendHomeChatCommand;
  if (!subscribe || !send) {
    return Promise.resolve({
      receiptMs: null,
      agentReadyMs: null,
      firstThinkingMs: null,
      firstTokenMs: null,
      doneMs: null,
      status: 'failed',
      error: 'Desktop bridge does not support chat streaming',
    });
  }

  return new Promise<TurnTimings>((resolve) => {
    const startedAt = performance.now();
    const elapsed = () => Math.round(performance.now() - startedAt);
    const timings: TurnTimings = {
      receiptMs: null,
      agentReadyMs: null,
      firstThinkingMs: null,
      firstTokenMs: null,
      doneMs: null,
      status: 'completed',
    };
    let settled = false;
    let doneStatus: DesktopBenchmarkStatus = 'completed';
    let streamError: string | undefined;
    let unsubscribe: () => void = () => {};
    let onAbort: () => void = () => {};
    let timer = 0;

    const finish = (status: DesktopBenchmarkStatus, error?: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      unsubscribe();
      resolve({ ...timings, status, ...(error ? { error } : {}) });
    };

    onAbort = () => {
      void send(threadId, { commandId: crypto.randomUUID(), kind: 'cancel' }).catch(() => {});
      finish('cancelled');
    };

    // The done event arrives before the thread is saved as idle. The next turn
    // is rejected until then, so the turn ends on the idle state frame.
    unsubscribe = subscribe(threadId, (frame) => {
      if (frame.type === 'event') {
        const data = frame.data as Record<string, unknown> | undefined;
        switch (data?.type) {
          case 'phase':
            if (data.phase === 'analysis' && timings.agentReadyMs === null) {
              timings.agentReadyMs = elapsed();
            }
            break;
          case 'thinking':
            if (timings.firstThinkingMs === null) timings.firstThinkingMs = elapsed();
            break;
          case 'token':
            if (timings.firstTokenMs === null) timings.firstTokenMs = elapsed();
            break;
          case 'error':
            streamError = typeof data.error === 'string' ? data.error : 'Agent error';
            break;
          case 'done':
            timings.doneMs = elapsed();
            doneStatus =
              data.semanticStatus === 'cancelled'
                ? 'cancelled'
                : data.semanticStatus === 'failed'
                  ? 'failed'
                  : 'completed';
            break;
        }
        return;
      }
      if (frame.type === 'state' && timings.doneMs !== null) {
        const state = frame.state as { threadStatus?: string } | undefined;
        if (state?.threadStatus && state.threadStatus !== 'running') {
          finish(doneStatus, streamError);
        }
      }
    });

    timer = window.setTimeout(() => {
      finish('timeout', `No reply after ${Math.round(timeoutMs / 1000)} s`);
    }, timeoutMs);
    signal.addEventListener('abort', onAbort, { once: true });

    send(threadId, { commandId: crypto.randomUUID(), kind: 'send', text: prompt, model })
      .then((receipt) => {
        timings.receiptMs = elapsed();
        if (receipt.status === 'rejected') {
          finish('rejected', receipt.reason ?? 'Command rejected');
        }
      })
      .catch((error: unknown) => {
        finish('failed', errorText(error, 'Send failed'));
      });
  });
}

/**
 * Runs each prompt against each model through the real desktop chat path:
 * renderer, IPC, main process, agent worker, and model. Each model gets its own
 * throwaway thread, which is deleted when the model finishes.
 */
export async function runDesktopChatBenchmark(
  bridge: ApexDesktopHomeChatBridge,
  options: DesktopBenchmarkOptions,
): Promise<void> {
  const { models, prompts, restartBeforeEachModel, signal, onProgress, onResult } = options;
  const timeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
  if (!bridge.startHomeChatThread) {
    throw new Error('Desktop bridge does not support local chat threads');
  }

  for (let m = 0; m < models.length; m += 1) {
    if (signal.aborted) return;
    const model = models[m];
    const failRow = (error: string): DesktopBenchmarkResult => ({
      model,
      turn: 1,
      freshWorker: false,
      prompt: prompts[0] ?? '',
      receiptMs: null,
      agentReadyMs: null,
      firstThinkingMs: null,
      firstTokenMs: null,
      doneMs: null,
      status: 'failed',
      error,
    });

    let freshWorker = false;
    if (restartBeforeEachModel && bridge.restartHomeChatWorker) {
      onProgress?.({
        model,
        modelIndex: m,
        modelCount: models.length,
        turn: 0,
        turnCount: prompts.length,
        step: 'restarting',
      });
      const restart = await bridge.restartHomeChatWorker();
      if (!restart.ok) {
        onResult?.(failRow('A chat turn is running. Wait for it to finish, then run again.'));
        return;
      }
      freshWorker = true;
    }

    let threadId: string;
    try {
      const started = await bridge.startHomeChatThread({
        kickoff: { project: 'Desktop', repo: '', model, pillLabel: 'Benchmark' },
        skipAutoKickoff: true,
      });
      threadId = started.threadId;
    } catch (error) {
      onResult?.(failRow(errorText(error, 'Could not start a benchmark thread')));
      continue;
    }

    try {
      for (let t = 0; t < prompts.length; t += 1) {
        if (signal.aborted) return;
        onProgress?.({
          model,
          modelIndex: m,
          modelCount: models.length,
          turn: t + 1,
          turnCount: prompts.length,
          step: 'running',
        });
        const timings = await runTimedTurn(bridge, threadId, model, prompts[t], signal, timeoutMs);
        onResult?.({
          model,
          turn: t + 1,
          freshWorker: freshWorker && t === 0,
          prompt: prompts[t],
          ...timings,
        });
        if (timings.status !== 'completed') break;
      }
    } finally {
      await bridge.deleteHomeChatThread?.(threadId).catch(() => undefined);
    }
  }
}
