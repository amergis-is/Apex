import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CloneProgressEvent, OrgProject, OrgRepo, OrgTeam } from '../shared/onboarding';
import { DemoIdentityProvider } from '../main/services/identity/demoIdentityProvider';
import { DemoRepoCloner } from '../main/services/onboarding/demoRepoCloner';
import {
  MemoryOnboardingStore,
  type PersistedOnboarding,
} from '../main/services/onboarding/onboardingStore';
import { OnboardingService } from '../main/services/onboarding/onboardingService';
import type {
  RepoCloner,
  RepoCloneProgress,
  RepoCloneRequest,
  RepoCloneResult,
} from '../main/services/onboarding/repoCloner';
import { DemoOrgDirectory } from '../main/services/orgDirectory/demoOrgDirectory';
import type { OrgDirectory } from '../main/services/orgDirectory/types';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

interface CreateServiceOverrides {
  store?: MemoryOnboardingStore;
  directory?: OrgDirectory;
  cloner?: RepoCloner;
  defaultCloneParentDir?: string;
  onCloneProgress?: (event: CloneProgressEvent) => void;
  onWorkspaceReady?: (workspaceDir: string) => void;
  onWorkspaceCleared?: () => void;
  isPlatformAdmin?: () => Promise<boolean>;
}

function createService(overrides: CreateServiceOverrides = {}): OnboardingService {
  return new OnboardingService({
    identity: new DemoIdentityProvider(),
    directory: overrides.directory ?? new DemoOrgDirectory(),
    store: overrides.store ?? new MemoryOnboardingStore(),
    cloner: overrides.cloner ?? new DemoRepoCloner(),
    defaultCloneParentDir: overrides.defaultCloneParentDir ?? makeTempDir('apex-onboarding-'),
    onCloneProgress: overrides.onCloneProgress,
    onWorkspaceReady: overrides.onWorkspaceReady,
    onWorkspaceCleared: overrides.onWorkspaceCleared,
    isPlatformAdmin: overrides.isPlatformAdmin,
  });
}

async function walkToClone(service: OnboardingService): Promise<void> {
  await service.signIn();
  const [team] = await service.listTeams();
  await service.selectTeam(team.id);
}

class FailingOnDocsCloner implements RepoCloner {
  async cloneRepo(
    request: RepoCloneRequest,
    onProgress: RepoCloneProgress,
  ): Promise<RepoCloneResult> {
    if (request.repo.id === 'demo-apex-docs') {
      throw new Error('network down');
    }
    onProgress(100);
    return { localPath: request.targetDir, status: 'cloned' };
  }
}

class SingleTeamDirectory implements OrgDirectory {
  async listMyTeams(): Promise<OrgTeam[]> {
    return [
      {
        id: 'demo-apex-platform',
        name: 'Platform Team',
        projectId: 'demo-apex',
        projectName: 'Apex',
        description: 'Internal product-building platform',
      },
    ];
  }

  async listRepos(project: OrgProject): Promise<OrgRepo[]> {
    return [
      { id: 'demo-apex-app', name: 'ai-pilot', projectId: project.id, defaultBranch: 'main' },
      { id: 'demo-apex-docs', name: 'apex-docs', projectId: project.id, defaultBranch: 'main' },
    ];
  }

  async close(): Promise<void> {}
}

class SlowCloner implements RepoCloner {
  async cloneRepo(
    request: RepoCloneRequest,
    onProgress: RepoCloneProgress,
  ): Promise<RepoCloneResult> {
    onProgress(10);
    await new Promise<never>((_resolve, reject) => {
      request.signal.addEventListener(
        'abort',
        () => {
          const error = new Error('Clone cancelled');
          error.name = 'AbortError';
          reject(error);
        },
        { once: true },
      );
    });
    throw new Error('unreachable');
  }
}

describe('OnboardingService', () => {
  it('walks sign-in, team, clone, then complete', async () => {
    const parentDir = makeTempDir('apex-onboarding-full-');
    const workspaceDirs: string[] = [];
    const service = createService({
      defaultCloneParentDir: parentDir,
      onWorkspaceReady: (dir) => {
        workspaceDirs.push(dir);
      },
    });

    expect(service.getState().step).toBe('sign-in');
    expect(service.getState().cloneParentDir).toBe(parentDir);

    expect((await service.signIn()).step).toBe('select-team');
    const teams = await service.listTeams();
    const picked = await service.selectTeam(teams[0].id);
    expect(picked.step).toBe('clone');
    expect(picked.team?.name).toBe('Platform Team');
    expect(picked.repos).toHaveLength(2);

    const done = await service.cloneSelectedRepos();
    expect(done.step).toBe('complete');
    expect(done.clones).toHaveLength(2);
    expect(done.clones[0].status).toBe('demo');

    const projectDir = path.join(parentDir, 'Apex');
    expect(path.dirname(done.clones[0].localPath)).toBe(projectDir);
    expect(fs.existsSync(path.join(done.clones[0].localPath, '.apex-demo.json'))).toBe(true);
    expect(workspaceDirs).toEqual([projectDir]);
  });

  it('remembers choices and clones across launches', async () => {
    const store = new MemoryOnboardingStore();
    const parentDir = makeTempDir('apex-onboarding-remember-');
    const first = createService({ store, defaultCloneParentDir: parentDir });
    await walkToClone(first);
    expect(first.getState().step).toBe('clone');
    await first.cloneSelectedRepos();

    const second = createService({ store, defaultCloneParentDir: parentDir });
    const state = second.getState();
    expect(state.step).toBe('complete');
    expect(state.clones).toHaveLength(2);
  });

  it('treats old saved state without clones as not done', async () => {
    const store = new MemoryOnboardingStore();
    store.save({
      user: {
        id: 'demo-user',
        displayName: 'Demo User',
        email: 'demo.user@amergis.com',
        orgName: 'Amergis',
        authMode: 'demo',
      },
      project: { id: 'demo-apex', name: 'Apex' },
      repos: [{ id: 'demo-apex-app', name: 'ai-pilot', projectId: 'demo-apex' }],
    } as unknown as PersistedOnboarding);

    const state = createService({ store }).getState();
    expect(state.team?.projectName).toBe('Apex');
    expect(state.step).toBe('clone');
  });

  it('treats old completed saved state as complete', async () => {
    const store = new MemoryOnboardingStore();
    store.save({
      user: {
        id: 'demo-user',
        displayName: 'Demo User',
        email: 'demo.user@amergis.com',
        orgName: 'Amergis',
        authMode: 'demo',
      },
      project: { id: 'demo-apex', name: 'Apex' },
      repos: [{ id: 'demo-apex-app', name: 'ai-pilot', projectId: 'demo-apex' }],
      clones: [
        { repoId: 'demo-apex-app', localPath: '/tmp/Apex/ai-pilot', status: 'cloned' },
      ],
    } as unknown as PersistedOnboarding);

    expect(createService({ store }).getState().step).toBe('complete');
  });

  it('keeps successful clones when a later repo fails', async () => {
    const events: CloneProgressEvent[] = [];
    const workspaceDirs: string[] = [];
    const service = createService({
      cloner: new FailingOnDocsCloner(),
      onCloneProgress: (event) => {
        events.push(event);
      },
      onWorkspaceReady: (dir) => {
        workspaceDirs.push(dir);
      },
    });
    await walkToClone(service);

    await expect(service.cloneSelectedRepos()).rejects.toThrow('network down');

    const state = service.getState();
    expect(state.step).toBe('clone');
    expect(state.clones.map((clone) => clone.repoId)).toEqual(['demo-apex-app']);
    expect(events.some((event) => event.type === 'failed' && event.repoId === 'demo-apex-docs')).toBe(true);
    expect(workspaceDirs).toEqual([]);
  });

  it('cancel stops the clone and stays on the clone step', async () => {
    const events: CloneProgressEvent[] = [];
    const service = createService({
      cloner: new SlowCloner(),
      onCloneProgress: (event) => {
        events.push(event);
      },
    });
    await walkToClone(service);

    const cloning = service.cloneSelectedRepos();
    service.cancelClone();
    const state = await cloning;

    expect(state.step).toBe('clone');
    expect(state.clones).toHaveLength(0);
    expect(events.some((event) => event.type === 'cancelled')).toBe(true);
  });

  it('uses a picked parent folder and rejects relative paths', async () => {
    const service = createService();
    await walkToClone(service);

    expect(() => service.setCloneParentDir('relative/folder')).toThrow('Pick a folder');
    const customParent = makeTempDir('apex-onboarding-custom-');
    expect(service.setCloneParentDir(customParent).cloneParentDir).toBe(customParent);

    const done = await service.cloneSelectedRepos();
    expect(done.step).toBe('complete');
    expect(done.clones[0].localPath.startsWith(customParent)).toBe(true);

    expect(() => service.setCloneParentDir(makeTempDir('apex-onboarding-late-'))).toThrow(
      'Start over',
    );
  });

  it('rejects calls made out of order and ids outside the lists', async () => {
    const service = createService();
    await expect(service.listTeams()).rejects.toThrow('Sign in first');
    await expect(service.cloneSelectedRepos()).rejects.toThrow('Sign in first');

    await service.signIn();
    await expect(service.cloneSelectedRepos()).rejects.toThrow('Pick a team first');
    await expect(service.selectTeam('nope')).rejects.toThrow('not in your list');
  });

  it('reset returns to sign-in and clears clones', async () => {
    const service = createService();
    await walkToClone(service);
    await service.cloneSelectedRepos();
    expect(service.getState().step).toBe('complete');

    const state = service.reset();
    expect(state.step).toBe('sign-in');
    expect(state.clones).toEqual([]);
  });

  it('ensureStarted signs in and auto-picks the only team', async () => {
    const service = createService({ directory: new SingleTeamDirectory() });

    const started = await service.ensureStarted();
    expect(started.user).not.toBeNull();
    expect(started.team?.name).toBe('Platform Team');
    expect(started.step).toBe('clone');
    expect(started.repos).toHaveLength(2);

    const done = await service.startBackgroundClone();
    expect(done.step).toBe('complete');
    expect(done.clones).toHaveLength(2);
  });

  it('ensureStarted leaves the choice open with two teams', async () => {
    const service = createService();

    const started = await service.ensureStarted();
    expect(started.user).not.toBeNull();
    expect(started.team).toBeNull();
    expect(started.step).toBe('select-team');
    expect(started.skippedForAdmin).toBe(false);
  });

  it('ensureStarted marks isPlatformAdmin and lets the admin skip explicitly', async () => {
    const service = createService({ isPlatformAdmin: async () => true });

    const started = await service.ensureStarted();
    expect(started.isPlatformAdmin).toBe(true);
    expect(started.skippedForAdmin).toBe(false);
    expect(started.step).toBe('select-team');

    const skipped = service.skipForAdmin();
    expect(skipped.step).toBe('complete');
    expect(skipped.skippedForAdmin).toBe(true);
    expect(skipped.team).toBeNull();
    expect(skipped.clones).toEqual([]);

    const cleared = await service.startWorkspaceSetup();
    expect(cleared.skippedForAdmin).toBe(false);
    expect(cleared.team).toBeNull();
    expect(cleared.step).toBe('select-team');
  });

  it('startWorkspaceSetup auto-picks the only team after an admin skip', async () => {
    const service = createService({
      directory: new SingleTeamDirectory(),
      isPlatformAdmin: async () => true,
    });

    await service.ensureStarted();
    service.skipForAdmin();
    expect(service.getState().skippedForAdmin).toBe(true);

    const started = await service.startWorkspaceSetup();
    expect(started.skippedForAdmin).toBe(false);
    expect(started.team?.name).toBe('Platform Team');
    expect(started.step).toBe('clone');

    const done = await service.startBackgroundClone();
    expect(done.step).toBe('complete');
  });

  it('startBackgroundClone keeps partial clones and does not throw on failure', async () => {
    const events: CloneProgressEvent[] = [];
    const service = createService({
      cloner: new FailingOnDocsCloner(),
      onCloneProgress: (event) => {
        events.push(event);
      },
    });
    await walkToClone(service);

    const state = await service.startBackgroundClone();
    expect(state.step).toBe('clone');
    expect(state.clones.map((clone) => clone.repoId)).toEqual(['demo-apex-app']);
    expect(events.some((event) => event.type === 'failed')).toBe(true);
  });

  it('lists update targets only for finished git clones', async () => {
    const cloner: RepoCloner = {
      cloneRepo: async (request) => ({ localPath: request.targetDir, status: 'cloned' }),
    };
    const targetCounts: number[] = [];
    const onWorkspaceCleared = jest.fn();
    const service: OnboardingService = createService({
      cloner,
      onWorkspaceReady: () => targetCounts.push(service.listUpdateTargets().length),
      onWorkspaceCleared,
    });
    await walkToClone(service);
    expect(service.listUpdateTargets()).toEqual([]);

    await service.cloneSelectedRepos();
    expect(targetCounts).toEqual([2]);
    expect(service.listUpdateTargets()[0]).toMatchObject({
      repoId: 'demo-apex-app',
      repoName: 'ai-pilot',
      defaultBranch: 'main',
    });

    onWorkspaceCleared.mockClear();
    service.skipForAdmin();
    expect(service.listUpdateTargets()).toEqual([]);
    service.reset();
    expect(service.listUpdateTargets()).toEqual([]);
    expect(onWorkspaceCleared).toHaveBeenCalledTimes(2);
  });

  it('lists no update targets for demo clones', async () => {
    const service = createService();
    await walkToClone(service);
    expect((await service.cloneSelectedRepos()).step).toBe('complete');
    expect(service.listUpdateTargets()).toEqual([]);
  });

  it('startBackgroundClone is a no-op once complete', async () => {
    const events: CloneProgressEvent[] = [];
    const service = createService({
      onCloneProgress: (event) => {
        events.push(event);
      },
    });
    await walkToClone(service);
    await service.cloneSelectedRepos();
    const eventCount = events.length;

    const state = await service.startBackgroundClone();
    expect(state.step).toBe('complete');
    expect(events).toHaveLength(eventCount);
  });
});
