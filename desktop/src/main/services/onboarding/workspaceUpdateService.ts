import type { RepoUpdateStatus, WorkspaceUpdateStatus } from '../../../shared/onboarding';
import type { ChatFileGate } from '../chatFileGate';
import {
  UPDATE_MESSAGES,
  type RepoUpdateOutcome,
  type RepoUpdater,
  type RepoUpdateTarget,
} from './repoUpdater';

export const UPDATE_INTERVAL_MS = 30 * 60_000;
/** App close waits this long for a file step. A step that takes longer finishes on its own. */
const CLOSE_WAIT_MS = 5_000;

export interface WorkspaceUpdateServiceDeps {
  updater: RepoUpdater;
  gate: ChatFileGate;
  /** Clones that can update now. Empty while setup, a clone, or an admin skip applies. */
  getTargets: () => RepoUpdateTarget[];
  log?: (message: string) => void;
}

/** Checks the cloned repos on app open, every 30 minutes, and on request. Never throws. */
export class WorkspaceUpdateService {
  private timer: NodeJS.Timeout | null = null;
  private current: { controller: AbortController; done: Promise<void> } | null = null;
  private closed = false;
  private waitingForChat = false;
  private lastUpdatedAt: string | null = null;
  private results = new Map<string, RepoUpdateStatus>();

  constructor(private readonly deps: WorkspaceUpdateServiceDeps) {}

  start(): void {
    if (this.timer || this.closed) return;
    this.timer = setInterval(() => this.updateNow(), UPDATE_INTERVAL_MS);
    this.timer.unref();
    this.updateNow();
  }

  /** Starts a run in the background. Does nothing when a run is active. */
  updateNow(): WorkspaceUpdateStatus {
    if (!this.closed && !this.current) {
      const targets = this.deps.getTargets();
      if (targets.length > 0) {
        const controller = new AbortController();
        const run = { controller, done: Promise.resolve() };
        this.current = run;
        run.done = this.runAll(targets, controller.signal).finally(() => {
          this.current = null;
        });
      }
    }
    return this.getStatus();
  }

  getStatus(): WorkspaceUpdateStatus {
    const targets = this.deps.getTargets();
    return {
      available: targets.length > 0,
      updating: this.current !== null,
      waitingForChat: this.waitingForChat,
      lastUpdatedAt: this.lastUpdatedAt,
      repos: targets.flatMap((target) => this.results.get(target.repoId) ?? []),
    };
  }

  /** Stops the active run and forgets its results. Called when the workspace changes. */
  reset(): void {
    this.current?.controller.abort();
    this.results.clear();
    this.lastUpdatedAt = null;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const run = this.current;
    if (!run) return;
    run.controller.abort();
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      run.done,
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, CLOSE_WAIT_MS);
      }),
    ]);
    clearTimeout(timeout);
  }

  private async runAll(targets: RepoUpdateTarget[], signal: AbortSignal): Promise<void> {
    let anyFailed = false;
    let anyCurrent = false;
    for (const target of targets) {
      const outcome = await this.runOne(target, signal);
      if (signal.aborted) return;
      this.results.set(target.repoId, {
        repoId: target.repoId,
        state: outcome.state,
        ...(outcome.message ? { message: outcome.message } : {}),
      });
      if (outcome.state === 'failed') {
        anyFailed = true;
        this.deps.log?.(
          `event=repo-update repo="${target.repoName}" result=failed detail="${outcome.detail ?? outcome.message ?? ''}"`,
        );
      } else if (outcome.state !== 'paused') {
        anyCurrent = true;
      }
    }
    if (anyCurrent && !anyFailed) this.lastUpdatedAt = new Date().toISOString();
  }

  private async runOne(target: RepoUpdateTarget, signal: AbortSignal): Promise<RepoUpdateOutcome> {
    try {
      return await this.deps.updater.updateRepo({
        target,
        signal,
        runFileStep: (work) =>
          this.deps.gate.runFileStep(work, signal, (waiting) => {
            this.waitingForChat = waiting;
          }),
      });
    } catch (error) {
      return {
        state: 'failed',
        message: UPDATE_MESSAGES.checkFailed,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
