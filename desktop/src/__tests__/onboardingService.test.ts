import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CloneProgressEvent, OrgRepo, OrgTeam } from '../shared/onboarding';
import {
  OnboardingService,
  type OnboardingServiceDeps,
} from '../main/services/onboarding/onboardingService';
import { FileOnboardingStore, MemoryOnboardingStore } from '../main/services/onboarding/onboardingStore';
import type { RepoCloner } from '../main/services/onboarding/repoCloner';
import { DemoOrgDirectory } from '../main/services/orgDirectory/demoOrgDirectory';
import type { OrgDirectory, OrgSnapshot } from '../main/services/orgDirectory/types';

const PARENT_DIR = path.join(os.tmpdir(), 'apex-onboarding-parent');

function repo(name: string, projectName = 'Apex'): OrgRepo {
  return {
    id: `amergis/${projectName}/${name}`.toLowerCase(),
    name,
    projectName,
    remoteUrl: `https://dev.azure.com/amergis/${projectName}/_git/${name}`,
  };
}

function team(id: string, status: OrgTeam['status'], repos: OrgRepo[] = []): OrgTeam {
  return {
    id,
    name: `Team ${id}`,
    status,
    repositoryNames: repos.map((entry) => entry.name),
    repos: status === 'approved' ? repos : [],
    description: '',
    rules: '',
  };
}

/** A server that the test can change between calls. */
class FakeDirectory implements OrgDirectory {
  userId = 'user-1';
  isPlatformAdmin = false;
  offline = false;
  loads = 0;

  constructor(public teams: OrgTeam[]) {}

  async load(): Promise<OrgSnapshot> {
    this.loads += 1;
    if (this.offline) throw new Error('Apex is not available.');
    return {
      user: {
        id: this.userId,
        displayName: 'Sam',
        email: 'sam@example.com',
        orgName: 'Amergis',
        authMode: 'sso',
      },
      isPlatformAdmin: this.isPlatformAdmin,
      teams: this.teams,
    };
  }

  async requestToJoin(teamIds: string[]): Promise<OrgSnapshot> {
    this.teams = this.teams.map((entry) =>
      teamIds.includes(entry.id) ? { ...entry, status: 'pending' } : entry,
    );
    return this.load();
  }

  async cancelRequest(teamId: string): Promise<OrgSnapshot> {
    this.teams = this.teams.map((entry) =>
      entry.id === teamId ? { ...entry, status: 'none' } : entry,
    );
    return this.load();
  }
}

const okCloner: RepoCloner = {
  cloneRepo: async (request) => ({ localPath: request.targetDir, status: 'cloned' }),
};

function createService(directory: OrgDirectory, overrides: Partial<OnboardingServiceDeps> = {}) {
  const events: CloneProgressEvent[] = [];
  const onWorkspaceReady = jest.fn();
  const onWorkspaceCleared = jest.fn();
  const service = new OnboardingService({
    directory,
    store: new MemoryOnboardingStore(),
    cloner: okCloner,
    defaultCloneParentDir: PARENT_DIR,
    onCloneProgress: (event) => events.push(event),
    onWorkspaceReady,
    onWorkspaceCleared,
    ...overrides,
  });
  return { service, events, onWorkspaceReady, onWorkspaceCleared };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
}

describe('OnboardingService', () => {
  it('walks choose, wait, approve, download, then complete', async () => {
    const app = repo('ai-pilot');
    const directory = new FakeDirectory([team('a', 'none'), team('b', 'none')]);
    const { service, onWorkspaceReady } = createService(directory);

    expect(service.getState().step).toBe('sign-in');
    expect((await service.ensureStarted()).step).toBe('select-team');
    expect((await service.joinTeams(['a', 'b'])).step).toBe('waiting');
    await expect(service.cloneSelectedRepos()).rejects.toThrow('Join a team first');

    directory.teams = [team('a', 'approved', [app]), team('b', 'pending')];
    expect((await service.ensureStarted()).step).toBe('clone');

    const done = await service.startBackgroundClone();
    expect(done.step).toBe('complete');
    expect(done.clones).toEqual([
      { repoId: app.id, localPath: path.join(PARENT_DIR, 'Apex', 'ai-pilot'), status: 'cloned' },
    ]);
    expect(onWorkspaceReady).toHaveBeenCalledWith({
      workspaceDir: path.join(PARENT_DIR, 'Apex'),
      teams: [directory.teams[0]],
      downloaded: true,
    });
  });

  it('returns to the team list after a cancelled or declined request', async () => {
    const directory = new FakeDirectory([team('a', 'none')]);
    const { service } = createService(directory);
    await service.joinTeams(['a']);
    expect((await service.cancelTeamRequest('a')).step).toBe('select-team');

    directory.teams = [team('a', 'rejected')];
    expect((await service.ensureStarted()).step).toBe('select-team');
  });

  it('downloads a shared repository once and uses the folder above two projects', async () => {
    const shared = repo('shared');
    const directory = new FakeDirectory([
      team('a', 'approved', [shared, repo('web', 'MaxView')]),
      team('b', 'approved', [shared]),
    ]);
    const { service } = createService(directory);
    await service.ensureStarted();

    const done = await service.startBackgroundClone();
    expect(done.clones).toHaveLength(2);
    expect(service.getWorkspaceDir()).toBe(PARENT_DIR);
  });

  it('downloads a repository that a team adds later without the setup screen', async () => {
    const first = repo('one');
    const second = repo('two');
    const directory = new FakeDirectory([team('a', 'approved', [first])]);
    const { service } = createService(directory);
    await service.ensureStarted();
    await service.startBackgroundClone();

    directory.teams = [team('a', 'approved', [first, second])];
    await service.syncTeams();
    expect(service.getState().step).toBe('complete');
    await flush();
    expect(service.getState().clones.map((clone) => clone.repoId)).toEqual([first.id, second.id]);
    expect(service.listUpdateTargets()).toHaveLength(2);
  });

  it('returns to the team list when an admin removes the last team', async () => {
    const directory = new FakeDirectory([team('a', 'approved', [repo('one')])]);
    const { service } = createService(directory);
    await service.ensureStarted();
    await service.startBackgroundClone();

    directory.teams = [team('a', 'none')];
    await service.syncTeams();
    expect(service.getState().step).toBe('select-team');
    expect(service.listUpdateTargets()).toEqual([]);
  });

  it('opens a saved setup without the server, but not a first run', async () => {
    const directory = new FakeDirectory([team('a', 'approved', [repo('one')])]);
    const store = new MemoryOnboardingStore();
    const first = createService(directory, { store }).service;
    await first.ensureStarted();
    await first.startBackgroundClone();

    directory.offline = true;
    const second = createService(directory, { store }).service;
    expect((await second.ensureStarted()).step).toBe('complete');
    await expect(createService(directory).service.ensureStarted()).rejects.toThrow('not available');
  });

  it('asks the server once per launch after setup is complete', async () => {
    const directory = new FakeDirectory([team('a', 'approved', [repo('one')])]);
    const { service } = createService(directory);
    await service.ensureStarted();
    await service.startBackgroundClone();
    const loads = directory.loads;
    await service.ensureStarted();
    expect(directory.loads).toBe(loads);
  });

  it('starts from zero when another person signs in', async () => {
    const directory = new FakeDirectory([team('a', 'approved', [repo('one')])]);
    const { service, onWorkspaceCleared } = createService(directory);
    await service.ensureStarted();
    await service.startBackgroundClone();

    directory.userId = 'user-2';
    directory.teams = [team('a', 'none')];
    await service.syncTeams();
    const state = service.getState();
    expect(state.user?.id).toBe('user-2');
    expect(state.step).toBe('select-team');
    expect(state.clones).toEqual([]);
    expect(onWorkspaceCleared).toHaveBeenCalled();
  });

  it('lets only a platform admin skip, and set up later', async () => {
    const directory = new FakeDirectory([team('a', 'none')]);
    const { service } = createService(directory);
    await service.ensureStarted();
    expect(() => service.skipForAdmin()).toThrow('Only a platform admin');

    directory.isPlatformAdmin = true;
    await service.ensureStarted();
    expect(service.skipForAdmin()).toMatchObject({ step: 'complete', skippedForAdmin: true });
    expect(service.getWorkspaceDir()).toBeNull();
    expect((await service.startWorkspaceSetup()).step).toBe('select-team');
  });

  it('keeps going after one failed repository and retries only that one', async () => {
    const directory = new FakeDirectory([team('a', 'approved', [repo('bad'), repo('good')])]);
    let broken = true;
    const cloned: string[] = [];
    const cloner: RepoCloner = {
      cloneRepo: async (request) => {
        if (request.repo.name === 'bad' && broken) throw new Error('network down');
        cloned.push(request.repo.name);
        return { localPath: request.targetDir, status: 'cloned' };
      },
    };
    const { service, events, onWorkspaceReady } = createService(directory, { cloner });
    await service.ensureStarted();

    expect((await service.startBackgroundClone()).step).toBe('clone');
    expect(events).toContainEqual(expect.objectContaining({ type: 'failed', repoName: 'bad' }));
    expect(onWorkspaceReady).not.toHaveBeenCalled();

    broken = false;
    expect((await service.startBackgroundClone()).step).toBe('complete');
    expect(cloned).toEqual(['good', 'bad']);
  });

  it('cancel stops the download and stays on the setup step', async () => {
    const directory = new FakeDirectory([team('a', 'approved', [repo('one')])]);
    const cloner: RepoCloner = {
      cloneRepo: (request) =>
        new Promise((_resolve, reject) => {
          request.signal.addEventListener('abort', () => reject(new Error('stopped')));
        }),
    };
    const { service, events } = createService(directory, { cloner });
    await service.ensureStarted();
    const cloning = service.cloneSelectedRepos();
    expect(service.getState().downloading).toBe(true);
    service.cancelClone();
    expect(await cloning).toMatchObject({
      step: 'clone',
      clones: [],
      downloading: false,
      downloadStopped: true,
    });
    expect(events.at(-1)?.type).toBe('cancelled');
  });

  it('changes the save folder and downloads again', async () => {
    const directory = new FakeDirectory([team('a', 'approved', [repo('one')])]);
    const { service } = createService(directory);
    await service.ensureStarted();
    await service.startBackgroundClone();

    expect(() => service.setCloneParentDir('relative/folder')).toThrow('Pick a folder');
    const other = path.join(os.tmpdir(), 'apex-onboarding-other');
    expect(service.setCloneParentDir(other).step).toBe('clone');
    const done = await service.startBackgroundClone();
    expect(done.clones[0].localPath.startsWith(other)).toBe(true);
  });
});

describe('FileOnboardingStore', () => {
  it('starts setup again for a file from before join requests', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-onboarding-store-'));
    try {
      const file = path.join(dir, 'onboarding.json');
      fs.writeFileSync(
        file,
        JSON.stringify({ user: { id: 'demo-user' }, team: { id: 't' }, cloneParentDir: 'C:\\Work' }),
      );
      expect(new FileOnboardingStore(file).load()).toMatchObject({
        user: null,
        teams: [],
        clones: [],
        cloneParentDir: 'C:\\Work',
        setupDone: false,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('DemoOrgDirectory', () => {
  it('approves a request after the wait', async () => {
    let now = 0;
    const directory = new DemoOrgDirectory(1_000, () => now);
    const [first] = (await directory.load()).teams;
    expect((await directory.requestToJoin([first.id])).teams[0]).toMatchObject({
      status: 'pending',
      repos: [],
    });
    now = 1_000;
    const [approved] = (await directory.load()).teams;
    expect(approved.status).toBe('approved');
    expect(approved.repos).toHaveLength(2);

    directory.reset();
    expect((await directory.load()).teams[0].status).toBe('none');
  });
});
