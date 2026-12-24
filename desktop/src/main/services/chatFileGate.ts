/**
 * Keeps chat turns and project file updates apart. A file step starts only
 * when no chat turn runs. A new chat turn waits for a running file step,
 * but only for a limited time.
 */
export class ChatFileGate {
  private readonly activeTurns = new Set<string>();
  private readonly waiters = new Set<() => void>();
  private fileStepRunning = false;

  constructor(private readonly maxTurnWaitMs = 15_000) {}

  /**
   * Marks a chat turn as running. Waits first when files are changing. After
   * the time limit the turn starts anyway, so a slow disk cannot block chat.
   */
  async beginTurn(runId: string): Promise<void> {
    const deadline = Date.now() + this.maxTurnWaitMs;
    while (this.fileStepRunning) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) break;
      await this.waitForChange({ timeoutMs: remainingMs });
    }
    // No await between the check above and this line, so a file step cannot start in between.
    this.activeTurns.add(runId);
  }

  endTurn(runId: string): void {
    if (this.activeTurns.delete(runId)) this.notify();
  }

  /** Called when the agent worker stops. Its turns cannot report an end. */
  endAllTurns(): void {
    if (this.activeTurns.size === 0) return;
    this.activeTurns.clear();
    this.notify();
  }

  /** Runs `work` when no chat turn runs. Throws an AbortError if `signal` aborts first. */
  async runFileStep<T>(
    work: () => Promise<T>,
    signal: AbortSignal,
    onWaitingChange?: (waiting: boolean) => void,
  ): Promise<T> {
    if (this.isBusy()) {
      onWaitingChange?.(true);
      try {
        while (this.isBusy() && !signal.aborted) {
          await this.waitForChange({ signal });
        }
      } finally {
        onWaitingChange?.(false);
      }
    }
    if (signal.aborted) {
      const error = new Error('File update cancelled');
      error.name = 'AbortError';
      throw error;
    }
    this.fileStepRunning = true;
    try {
      return await work();
    } finally {
      this.fileStepRunning = false;
      this.notify();
    }
  }

  private isBusy(): boolean {
    return this.activeTurns.size > 0 || this.fileStepRunning;
  }

  private notify(): void {
    for (const waiter of [...this.waiters]) waiter();
  }

  private waitForChange(options: { signal?: AbortSignal; timeoutMs?: number }): Promise<void> {
    return new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | undefined;
      const done = (): void => {
        clearTimeout(timer);
        this.waiters.delete(done);
        options.signal?.removeEventListener('abort', done);
        resolve();
      };
      if (options.timeoutMs !== undefined) timer = setTimeout(done, options.timeoutMs);
      options.signal?.addEventListener('abort', done, { once: true });
      this.waiters.add(done);
    });
  }
}
