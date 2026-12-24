import path from 'node:path';
import type {
  CloneProgressEvent,
  DesktopUser,
  OnboardingState,
  OnboardingStep,
  OrgProject,
  OrgTeam,
  RepoCloneRecord,
} from '../../../shared/onboarding';
import type { IdentityProvider } from '../identity/demoIdentityProvider';
import type { OrgDirectory } from '../orgDirectory/types';
import { EMPTY_ONBOARDING, type OnboardingStore, type PersistedOnboarding } from './onboardingStore';
import { toSafeFolderName, type RepoCloner } from './repoCloner';
import type { RepoUpdateTarget } from './repoUpdater';

export interface OnboardingServiceDeps {
  identity: IdentityProvider;
  directory: OrgDirectory;
  store: OnboardingStore;
  cloner: RepoCloner;
  /** Default clone parent folder, for example `~/ApexRepos`. */
  defaultCloneParentDir: string;
  /** Pushes clone progress to the renderer. Optional for tests. */
  onCloneProgress?: (event: CloneProgressEvent) => void;
  /** Called with the project folder after every selected repo is on disk. */
  onWorkspaceReady?: (workspaceDir: string) => void;
  /** Called when the saved clones no longer apply: reset, admin skip, or a new team. */
  onWorkspaceCleared?: () => void;
  /**
   * True when the signed-in web user is a platform (Super) admin. Verified
   * server-side by the main process. Admins skip workspace setup fully.
   * Optional for tests. Any error reads as false.
   */
  isPlatformAdmin?: () => Promise<boolean>;
}

/**
 * Zero-touch first run: sign in -> auto-pick the team -> clone in the
 * background. The user makes no choices. `ensureStarted` runs on the first
 * state read: it signs in, skips setup for platform admins, and picks the
 * team when the directory returns exactly one. With two or more teams the
 * state stays at `select-team` and the Workspace panel asks once. The
 * picked team is saved, so later launches go straight to `complete`.
 * The clone step is complete only when every repo has a clone record.
 */
export class OnboardingService {
  private data: PersistedOnboarding;
  private teamCache: OrgTeam[] | null = null;
  private activeClone: AbortController | null = null;
  private platformAdmin = false;

  constructor(private readonly deps: OnboardingServiceDeps) {
    const loaded = deps.store.load() as PersistedOnboarding & {
      project?: OrgProject | null;
    };
    // Old saved files held a project. Treat that project as the picked team.
    this.data = {
      ...loaded,
      skippedForAdmin: loaded.skippedForAdmin === true,
      team:
        loaded.team ??
        (loaded.project
          ? {
              id: `legacy-${loaded.project.id}`,
              name: loaded.project.name,
              projectId: loaded.project.id,
              projectName: loaded.project.name,
              description: loaded.project.description,
            }
          : null),
    };
  }

  getState(): OnboardingState {
    return {
      step: this.step(),
      user: this.data.user,
      team: this.data.team,
      repos: this.data.repos,
      clones: this.data.clones,
      cloneParentDir: this.effectiveCloneParentDir(),
      skippedForAdmin: this.data.skippedForAdmin,
      isPlatformAdmin: this.platformAdmin,
    };
  }

  /** Clones that can take updates now. Empty during setup, a clone, or an admin skip. */
  listUpdateTargets(): RepoUpdateTarget[] {
    if (this.data.skippedForAdmin || this.activeClone || this.step() !== 'complete') return [];
    return this.data.clones.flatMap((clone) => {
      const repo = this.data.repos.find((candidate) => candidate.id === clone.repoId);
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
   * Runs the zero-touch first run once per launch. Safe to call on every
   * state read: after setup settles it only returns the current state.
   * Platform admins still see the welcome screen and can click Skip setup.
   */
  async ensureStarted(): Promise<OnboardingState> {
    if (!this.data.user) await this.signIn();
    this.platformAdmin = await this.isPlatformAdminSafe();
    if (this.data.skippedForAdmin) return this.getState();
    if (this.data.team) return this.getState();
    await this.resolveInitialTeam();
    return this.getState();
  }

  /** Skips workspace setup for a platform admin and marks onboarding complete. */
  skipForAdmin(): OnboardingState {
    this.activeClone?.abort();
    this.update({ skippedForAdmin: true });
    this.deps.onWorkspaceCleared?.();
    return this.getState();
  }

  /**
   * Clears the admin skip and resolves the team the same way first run
   * does. Called from the Workspace panel when an admin wants a workspace.
   */
  async startWorkspaceSetup(): Promise<OnboardingState> {
    if (!this.data.user) await this.signIn();
    if (!this.data.skippedForAdmin) return this.getState();
    this.update({ skippedForAdmin: false });
    await this.resolveInitialTeam();
    return this.getState();
  }

  /**
   * Starts the clone in the background and waits for it in the main
   * process. Never throws: a failed clone already emitted a `failed`
   * progress event, and the caller retries by calling this again. Safe
   * to call while a clone runs or after setup completes (a no-op then).
   */
  async startBackgroundClone(): Promise<OnboardingState> {
    if (this.activeClone || this.step() !== 'clone') return this.getState();
    try {
      await this.cloneSelectedRepos();
    } catch {
      // The `failed` event carries the message. State keeps partial clones.
    }
    return this.getState();
  }

  async signIn(): Promise<OnboardingState> {
    const user = await this.deps.identity.signIn();
    this.teamCache = null;
    this.update({ user, team: null, repos: [], clones: [], skippedForAdmin: false });
    return this.getState();
  }

  async listTeams(): Promise<OrgTeam[]> {
    return this.loadTeams();
  }

  /**
   * Picks a team and loads every repo in the team's project.
   * Stage B bundles narrow the repo list the directory returns per team.
   */
  async selectTeam(teamId: string): Promise<OnboardingState> {
    const teams = this.teamCache ?? (await this.loadTeams());
    const team = teams.find((candidate) => candidate.id === teamId);
    if (!team) throw new Error('Team is not in your list');
    await this.pickTeam(team);
    return this.getState();
  }

  private async loadTeams(): Promise<OrgTeam[]> {
    const user = this.requireUser();
    this.teamCache = await this.deps.directory.listMyTeams(user);
    return this.teamCache;
  }

  private async pickTeam(team: OrgTeam): Promise<void> {
    const repos = await this.deps.directory.listRepos({
      id: team.projectId,
      name: team.projectName,
    });
    if (repos.length === 0) {
      throw new Error('No project files found for this team. Ask an admin for help.');
    }
    this.update({ team, repos, clones: [] });
    this.deps.onWorkspaceCleared?.();
  }

  /**
   * Auto-picks the team when the directory returns exactly one. With zero
   * or several teams nothing is picked and the Workspace panel guides the
   * user. Failures leave state untouched so the next read retries.
   */
  private async resolveInitialTeam(): Promise<void> {
    let teams: OrgTeam[];
    try {
      teams = await this.loadTeams();
    } catch {
      return;
    }
    if (teams.length !== 1) return;
    try {
      await this.pickTeam(teams[0]);
    } catch {
      // The panel lists the team; picking it there shows the same error.
    }
  }

  private async isPlatformAdminSafe(): Promise<boolean> {
    if (!this.deps.isPlatformAdmin) return false;
    try {
      return await this.deps.isPlatformAdmin();
    } catch {
      return false;
    }
  }

  /** Sets the parent folder for clones. Pass null to use the default folder. */
  setCloneParentDir(dir: string | null): OnboardingState {
    if (this.step() === 'complete') {
      throw new Error('Onboarding is complete. Start over to pick a different folder.');
    }
    if (dir !== null && !path.isAbsolute(dir)) {
      throw new Error('Pick a folder on this computer');
    }
    this.update({ cloneParentDir: dir?.trim() ? dir.trim() : null, clones: [] });
    return this.getState();
  }

  /**
   * Clones every selected repo that is not on disk yet.
   * Successful repos stay saved, so a retry only downloads what failed.
   * Throws a plain error message on failure. Returns state when cancelled.
   */
  async cloneSelectedRepos(): Promise<OnboardingState> {
    const team = this.requireTeam();
    const project: OrgProject = { id: team.projectId, name: team.projectName };
    if (this.data.repos.length === 0) {
      // Recovery path for old saved state that has a team but no repos yet.
      const repos = await this.deps.directory.listRepos(project);
      if (repos.length === 0) {
        throw new Error('No project files found for this team. Ask an admin for help.');
      }
      this.update({ repos });
    }
    if (this.activeClone) throw new Error('Clone already in progress');

    const controller = new AbortController();
    this.activeClone = controller;
    const projectDir = path.join(
      this.effectiveCloneParentDir(),
      toSafeFolderName(project.name),
    );

    try {
      for (const repo of this.data.repos) {
        if (controller.signal.aborted) break;
        if (this.data.clones.some((clone) => clone.repoId === repo.id)) {
          this.emit({
            type: 'cloned',
            repoId: repo.id,
            repoName: repo.name,
            percent: 100,
            localPath: this.clonePathFor(repo.id),
            status: 'existing',
          });
          continue;
        }

        const targetDir = path.join(projectDir, toSafeFolderName(repo.name));
        this.emit({ type: 'started', repoId: repo.id, repoName: repo.name, percent: 0 });

        let result: Awaited<ReturnType<RepoCloner['cloneRepo']>>;
        try {
          result = await this.deps.cloner.cloneRepo(
            { repo, project, targetDir, signal: controller.signal },
            (percent) => {
              this.emit({
                type: 'progress',
                repoId: repo.id,
                repoName: repo.name,
                percent,
              });
            },
          );
        } catch (error) {
          if (controller.signal.aborted) break;
          const message = error instanceof Error ? error.message : String(error);
          this.emit({ type: 'failed', repoId: repo.id, repoName: repo.name, error: message });
          throw new Error(message);
        }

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

      if (controller.signal.aborted) {
        this.emit({ type: 'cancelled' });
        return this.getState();
      }

      if (this.step() !== 'complete') {
        throw new Error('Clone did not finish. Try again.');
      }

      this.emit({ type: 'complete' });
      // The clone is over, so the callback below can start an update check.
      this.activeClone = null;
      try {
        this.deps.onWorkspaceReady?.(projectDir);
      } catch {
        // Workspace wiring must never fail onboarding. The user can pick the folder later.
      }
      return this.getState();
    } finally {
      this.activeClone = null;
    }
  }

  /** Stops the running clone, if any. Returns the current state right away. */
  cancelClone(): OnboardingState {
    this.activeClone?.abort();
    return this.getState();
  }

  /** Stops any running clone. Called when the app closes. */
  close(): void {
    this.activeClone?.abort();
    this.activeClone = null;
  }

  reset(): OnboardingState {
    this.activeClone?.abort();
    this.activeClone = null;
    this.teamCache = null;
    this.update({ ...EMPTY_ONBOARDING });
    this.deps.onWorkspaceCleared?.();
    return this.getState();
  }

  private step(): OnboardingStep {
    if (this.data.skippedForAdmin) return 'complete';
    if (!this.data.user) return 'sign-in';
    if (!this.data.team) return 'select-team';
    if (this.data.repos.length === 0) return 'clone';
    if (!this.allSelectedReposCloned()) return 'clone';
    return 'complete';
  }

  private allSelectedReposCloned(): boolean {
    return this.data.repos.every((repo) =>
      this.data.clones.some((clone) => clone.repoId === repo.id),
    );
  }

  private clonePathFor(repoId: string): string | undefined {
    return this.data.clones.find((clone) => clone.repoId === repoId)?.localPath;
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

  private requireUser(): DesktopUser {
    if (!this.data.user) throw new Error('Sign in first');
    return this.data.user;
  }

  private requireTeam(): OrgTeam {
    this.requireUser();
    if (!this.data.team) throw new Error('Pick a team first');
    return this.data.team;
  }

  private update(patch: Partial<PersistedOnboarding>): void {
    this.data = { ...this.data, ...patch };
    this.deps.store.save(this.data);
  }
}
