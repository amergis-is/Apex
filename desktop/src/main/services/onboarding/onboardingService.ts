import path from 'node:path';
import type {
  CloneProgressEvent,
  OnboardingState,
  OnboardingStep,
  OrgRepo,
  OrgTeam,
  RepoCloneRecord,
} from '../../../shared/onboarding';
import type { OrgDirectory, OrgSnapshot } from '../orgDirectory/types';
import { EMPTY_ONBOARDING, type OnboardingStore, type PersistedOnboarding } from './onboardingStore';
import { toSafeFolderName, type RepoCloner } from './repoCloner';
import type { RepoUpdateTarget } from './repoUpdater';

export interface WorkspaceReadyEvent {
  /** Folder that holds every repository of the user's teams. */
  workspaceDir: string;
  /** Approved teams, with their rules. */
  teams: OrgTeam[];
  /** True after a download. False when only the team list was read again. */
  downloaded: boolean;
}

export interface OnboardingServiceDeps {
  directory: OrgDirectory;
  store: OnboardingStore;
  cloner: RepoCloner;
  /** Default clone parent folder, for example `~/ApexRepos`. */
  defaultCloneParentDir: string;
  /** Pushes clone progress to the renderer. Optional for tests. */
  onCloneProgress?: (event: CloneProgressEvent) => void;
  /** Called when every repository is on disk, and after each later team check. */
  onWorkspaceReady?: (event: WorkspaceReadyEvent) => void;
  /** Called when saved clones no longer apply: reset, admin skip, new folder, or new user. */
  onWorkspaceCleared?: () => void;
}

/**
 * First run: choose teams -> wait for approval -> download -> complete.
 *
 * The Apex server owns the user, the teams, and the join status. This class
 * keeps the last answer and derives the step from it. After the first setup,
 * `syncTeams` picks up new teams and repositories and downloads them with no
 * setup screen.
 */
export class OnboardingService {
  private data: PersistedOnboarding;
  private activeClone: AbortController | null = null;
  private activeSync: Promise<void> | null = null;
  private platformAdmin = false;
  /** True after the first good answer from the server in this launch. */
  private loadedOnce = false;

  constructor(private readonly deps: OnboardingServiceDeps) {
    this.data = { ...EMPTY_ONBOARDING, ...deps.store.load() };
  }

  getState(): OnboardingState {
    return {
      step: this.step(),
      user: this.data.user,
      teams: this.data.teams,
      repos: this.repos(),
      clones: this.data.clones,
      cloneParentDir: this.effectiveCloneParentDir(),
      downloading: this.activeClone !== null,
      downloadStopped: this.data.downloadStopped,
      skippedForAdmin: this.data.skippedForAdmin,
      isPlatformAdmin: this.platformAdmin,
    };
  }

  /** Folder for the local agent. Null until the first setup finishes. */
  getWorkspaceDir(): string | null {
    if (this.data.skippedForAdmin || this.step() !== 'complete') return null;
    return this.workspaceDir();
  }

  /** Clones that can take updates now. Empty during setup, a clone, or an admin skip. */
  listUpdateTargets(): RepoUpdateTarget[] {
    if (this.data.skippedForAdmin || this.activeClone || this.step() !== 'complete') return [];
    const repos = this.repos();
    return this.data.clones.flatMap((clone) => {
      const repo = repos.find((candidate) => candidate.id === clone.repoId);
      // Demo clones are plain folders, not git folders.
      if (!repo || clone.status === 'demo') return [];
      return [
        {
          repoId: repo.id,
          repoName: repo.name,
          localPath: clone.localPath,
          remoteUrl: repo.remoteUrl,
          defaultBranch: repo.defaultBranch,
        },
      ];
    });
  }

  /**
   * Called on every state read. Asks the server during setup, so an approval
   * shows up on the waiting screen. After setup it asks once per launch, and
   * `syncTeams` runs on a timer. A saved setup still opens without the server.
   */
  async ensureStarted(): Promise<OnboardingState> {
    const settled = this.step() === 'complete';
    if (settled && this.loadedOnce) return this.getState();
    try {
      await this.syncTeams();
    } catch (error) {
      if (!settled) throw error;
    }
    return this.getState();
  }

  /** Reads the teams again. Starts a download when a finished setup has new repositories. */
  syncTeams(): Promise<void> {
    this.activeSync ??= this.runSync().finally(() => {
      this.activeSync = null;
    });
    return this.activeSync;
  }

  async joinTeams(teamIds: string[]): Promise<OnboardingState> {
    this.apply(await this.deps.directory.requestToJoin(teamIds));
    this.downloadNewRepos();
    return this.getState();
  }

  async cancelTeamRequest(teamId: string): Promise<OnboardingState> {
    this.apply(await this.deps.directory.cancelRequest(teamId));
    return this.getState();
  }

  /** Skips workspace setup for a platform admin and marks onboarding complete. */
  skipForAdmin(): OnboardingState {
    if (!this.platformAdmin) throw new Error('Only a platform admin can skip setup');
    this.activeClone?.abort();
    this.update({ skippedForAdmin: true });
    this.deps.onWorkspaceCleared?.();
    return this.getState();
  }

  /** Clears the admin skip. Called from the Workspace panel when an admin wants files. */
  async startWorkspaceSetup(): Promise<OnboardingState> {
    if (!this.data.skippedForAdmin) return this.getState();
    await this.syncTeams();
    this.update({ skippedForAdmin: false });
    return this.getState();
  }

  /**
   * Starts the clone in the background and waits for it in the main
   * process. Never throws: a failed clone already emitted a `failed`
   * progress event, and the caller retries by calling this again. Safe
   * to call while a clone runs or when every repository is on disk.
   */
  async startBackgroundClone(): Promise<OnboardingState> {
    if (this.activeClone || !this.needsClone()) return this.getState();
    try {
      await this.cloneSelectedRepos();
    } catch {
      // The `failed` event carries the message. State keeps partial clones.
    }
    return this.getState();
  }

  /** Sets the parent folder for clones. The files download again into the new folder. */
  setCloneParentDir(dir: string | null): OnboardingState {
    if (this.activeClone) throw new Error('Wait until the files are saved, then change the folder.');
    if (dir !== null && !path.isAbsolute(dir)) {
      throw new Error('Pick a folder on this computer');
    }
    this.update({
      cloneParentDir: dir?.trim() ? dir.trim() : null,
      clones: [],
      setupDone: false,
    });
    this.deps.onWorkspaceCleared?.();
    return this.getState();
  }

  /**
   * Clones every repository that is not on disk yet. One failed repository
   * does not stop the others, and a retry only downloads what failed.
   * Throws a plain error message on failure. Returns state when cancelled.
   */
  async cloneSelectedRepos(): Promise<OnboardingState> {
    const repos = this.repos();
    if (repos.length === 0) throw new Error('Join a team first');
    if (this.activeClone) throw new Error('Clone already in progress');

    const controller = new AbortController();
    this.activeClone = controller;
    this.update({ downloadStopped: false });
    let firstError: string | null = null;

    try {
      for (const repo of repos) {
        if (controller.signal.aborted) break;
        const saved = this.data.clones.find((clone) => clone.repoId === repo.id);
        if (saved) {
          this.emit({
            type: 'cloned',
            repoId: repo.id,
            repoName: repo.name,
            percent: 100,
            localPath: saved.localPath,
            status: 'existing',
          });
          continue;
        }
        try {
          await this.cloneOne(repo, controller.signal);
        } catch (error) {
          if (controller.signal.aborted) break;
          const message = error instanceof Error ? error.message : String(error);
          console.error('[onboarding] Download failed:', message);
          this.emit({ type: 'failed', repoId: repo.id, repoName: repo.name, error: message });
          firstError ??= message;
        }
      }

      if (!controller.signal.aborted && firstError) throw new Error(firstError);
    } finally {
      if (this.activeClone === controller) this.activeClone = null;
    }

    // Read the state after the download is cleared, so it does not say "downloading".
    if (controller.signal.aborted) {
      this.emit({ type: 'cancelled' });
      return this.getState();
    }

    this.update({ setupDone: true });
    this.emit({ type: 'complete' });
    this.notifyReady(true);
    return this.getState();
  }

  /** The user's Stop. It stays in effect after a refresh or a restart. */
  cancelClone(): OnboardingState {
    if (this.activeClone) this.update({ downloadStopped: true });
    this.activeClone?.abort();
    return this.getState();
  }

  /** Stops any running clone. Called when the app closes. */
  close(): void {
    this.activeClone?.abort();
    this.activeClone = null;
  }

  /** Forgets this computer's setup. Team approvals stay on the server. */
  reset(): OnboardingState {
    this.activeClone?.abort();
    this.activeClone = null;
    this.loadedOnce = false;
    this.update({ ...EMPTY_ONBOARDING });
    this.deps.onWorkspaceCleared?.();
    return this.getState();
  }

  private async runSync(): Promise<void> {
    this.apply(await this.deps.directory.load());
    this.downloadNewRepos();
  }

  private apply(snapshot: OrgSnapshot): void {
    this.loadedOnce = true;
    this.platformAdmin = snapshot.isPlatformAdmin;
    const sameUser = this.data.user?.id === snapshot.user.id;
    if (this.data.user && !sameUser) {
      // Another person signed in on this computer. Their setup starts from zero.
      this.activeClone?.abort();
      this.update({ ...EMPTY_ONBOARDING, user: snapshot.user, teams: snapshot.teams });
      this.deps.onWorkspaceCleared?.();
      return;
    }
    const repoIds = new Set(approvedRepos(snapshot.teams).map((repo) => repo.id));
    this.update({
      user: snapshot.user,
      teams: snapshot.teams,
      clones: this.data.clones.filter((clone) => repoIds.has(clone.repoId)),
      // Only a verified platform admin keeps the skip.
      skippedForAdmin: this.data.skippedForAdmin && snapshot.isPlatformAdmin,
      setupDone: this.data.setupDone && repoIds.size > 0,
    });
  }

  /** The setup screen starts the first download. This covers what a team adds later. */
  private downloadNewRepos(): void {
    if (!this.data.setupDone || this.data.skippedForAdmin || this.activeClone) return;
    if (this.data.downloadStopped) return;
    if (this.needsClone()) {
      void this.startBackgroundClone();
    } else {
      this.notifyReady(false);
    }
  }

  private async cloneOne(repo: OrgRepo, signal: AbortSignal): Promise<void> {
    const targetDir = path.join(
      this.effectiveCloneParentDir(),
      toSafeFolderName(repo.projectName),
      toSafeFolderName(repo.name),
    );
    this.emit({ type: 'started', repoId: repo.id, repoName: repo.name, percent: 0 });
    const result = await this.deps.cloner.cloneRepo({ repo, targetDir, signal }, (percent, detail) => {
      this.emit({ type: 'progress', repoId: repo.id, repoName: repo.name, percent, detail });
    });
    if (signal.aborted) return;
    const record: RepoCloneRecord = {
      repoId: repo.id,
      localPath: result.localPath,
      status: result.status,
    };
    this.update({ clones: [...this.data.clones, record] });
    this.emit({
      type: 'cloned',
      repoId: repo.id,
      repoName: repo.name,
      percent: 100,
      localPath: result.localPath,
      status: result.status,
    });
  }

  private notifyReady(downloaded: boolean): void {
    try {
      this.deps.onWorkspaceReady?.({
        workspaceDir: this.workspaceDir(),
        teams: this.data.teams.filter((team) => team.status === 'approved'),
        downloaded,
      });
    } catch {
      // Workspace wiring must never fail onboarding. The user can pick the folder later.
    }
  }

  private step(): OnboardingStep {
    if (this.data.skippedForAdmin) return 'complete';
    if (!this.data.user) return 'sign-in';
    if (this.repos().length > 0) return this.data.setupDone ? 'complete' : 'clone';
    return this.data.teams.some((team) => team.status === 'pending') ? 'waiting' : 'select-team';
  }

  /** Repositories of every approved team. A repository in two teams appears once. */
  private repos(): OrgRepo[] {
    return approvedRepos(this.data.teams);
  }

  private needsClone(): boolean {
    return this.repos().some(
      (repo) => !this.data.clones.some((clone) => clone.repoId === repo.id),
    );
  }

  /** The project folder when all repositories share one. Otherwise the folder above. */
  private workspaceDir(): string {
    const folders = new Set(this.repos().map((repo) => toSafeFolderName(repo.projectName)));
    const parent = this.effectiveCloneParentDir();
    return folders.size === 1 ? path.join(parent, [...folders][0]) : parent;
  }

  private effectiveCloneParentDir(): string {
    return this.data.cloneParentDir ?? this.deps.defaultCloneParentDir;
  }

  private emit(event: CloneProgressEvent): void {
    try {
      this.deps.onCloneProgress?.(event);
    } catch {
      // A broken progress listener must never break a clone.
    }
  }

  private update(patch: Partial<PersistedOnboarding>): void {
    this.data = { ...this.data, ...patch };
    this.deps.store.save(this.data);
  }
}

function approvedRepos(teams: OrgTeam[]): OrgRepo[] {
  const byId = new Map<string, OrgRepo>();
  for (const team of teams) {
    if (team.status !== 'approved') continue;
    for (const repo of team.repos) {
      if (!byId.has(repo.id)) byId.set(repo.id, repo);
    }
  }
  return [...byId.values()];
}
