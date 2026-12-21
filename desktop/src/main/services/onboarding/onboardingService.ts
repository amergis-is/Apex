import type {
  DesktopUser,
  OnboardingState,
  OnboardingStep,
  OrgProject,
  OrgRepo,
} from '../../../shared/onboarding';
import type { IdentityProvider } from '../identity/demoIdentityProvider';
import type { OrgDirectory } from '../orgDirectory/types';
import { EMPTY_ONBOARDING, type OnboardingStore, type PersistedOnboarding } from './onboardingStore';

export interface OnboardingServiceDeps {
  identity: IdentityProvider;
  directory: OrgDirectory;
  store: OnboardingStore;
}

/**
 * Flow: sign in -> pick project -> pick repos.
 * Each choice is saved, so a later launch goes straight to `complete`.
 */
export class OnboardingService {
  private data: PersistedOnboarding;
  private projectCache: OrgProject[] | null = null;
  private repoCache: OrgRepo[] | null = null;

  constructor(private readonly deps: OnboardingServiceDeps) {
    this.data = deps.store.load();
  }

  getState(): OnboardingState {
    return { step: this.step(), ...this.data };
  }

  async signIn(): Promise<OnboardingState> {
    const user = await this.deps.identity.signIn();
    this.update({ user, project: null, repos: [] });
    return this.getState();
  }

  async listProjects(): Promise<OrgProject[]> {
    const user = this.requireUser();
    this.projectCache = await this.deps.directory.listMyProjects(user);
    return this.projectCache;
  }

  async selectProject(projectId: string): Promise<OnboardingState> {
    const projects = this.projectCache ?? (await this.listProjects());
    const project = projects.find((candidate) => candidate.id === projectId);
    if (!project) throw new Error('Project is not in your list');
    this.repoCache = null;
    this.update({ project, repos: [] });
    return this.getState();
  }

  async listRepos(): Promise<OrgRepo[]> {
    const project = this.requireProject();
    this.repoCache = await this.deps.directory.listRepos(project);
    return this.repoCache;
  }

  async selectRepos(repoIds: string[]): Promise<OnboardingState> {
    if (repoIds.length === 0) throw new Error('Select at least one repo');
    const available = this.repoCache ?? (await this.listRepos());
    const repos = repoIds.map((id) => {
      const repo = available.find((candidate) => candidate.id === id);
      if (!repo) throw new Error('Repo is not in the selected project');
      return repo;
    });
    this.update({ repos });
    return this.getState();
  }

  reset(): OnboardingState {
    this.projectCache = null;
    this.repoCache = null;
    this.update({ ...EMPTY_ONBOARDING });
    return this.getState();
  }

  private step(): OnboardingStep {
    if (!this.data.user) return 'sign-in';
    if (!this.data.project) return 'select-project';
    if (this.data.repos.length === 0) return 'select-repos';
    return 'complete';
  }

  private requireUser(): DesktopUser {
    if (!this.data.user) throw new Error('Sign in first');
    return this.data.user;
  }

  private requireProject(): OrgProject {
    this.requireUser();
    if (!this.data.project) throw new Error('Select a project first');
    return this.data.project;
  }

  private update(patch: Partial<PersistedOnboarding>): void {
    this.data = { ...this.data, ...patch };
    this.deps.store.save(this.data);
  }
}
