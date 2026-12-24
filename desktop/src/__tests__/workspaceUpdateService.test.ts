import { ChatFileGate } from '../main/services/chatFileGate';
import type {
  RepoUpdateOutcome,
  RepoUpdater,
  RepoUpdateRequest,
  RepoUpdateTarget,
} from '../main/services/onboarding/repoUpdater';
import {
  UPDATE_INTERVAL_MS,
  WorkspaceUpdateService,
} from '../main/services/onboarding/workspaceUpdateService';

const TARGETS: RepoUpdateTarget[] = [
  { repoId: 'r1', repoName: 'one', localPath: '/tmp/one' },
  { repoId: 'r2', repoName: 'two', localPath: '/tmp/two' },
];

class FakeUpdater implements RepoUpdater {
  readonly requests: RepoUpdateRequest[] = [];
  handler: (request: RepoUpdateRequest) => Promise<RepoUpdateOutcome> = async () => ({
    state: 'current',
  });

  updateRepo(request: RepoUpdateRequest): Promise<RepoUpdateOutcome> {
    this.requests.push(request);
    return this.handler(request);
  }
}

/** Lets pending promise callbacks run. Works with fake timers. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

function createService(targets: RepoUpdateTarget[] = TARGETS) {
  const updater = new FakeUpdater();
  const gate = new ChatFileGate();
  const log = jest.fn();
  let currentTargets = targets;
  const service = new WorkspaceUpdateService({
    updater,
    gate,
    getTargets: () => currentTargets,
    log,
  });
  return {
    updater,
    gate,
    log,
    service,
    setTargets: (next: RepoUpdateTarget[]) => {
      currentTargets = next;
    },
  };
}

describe('WorkspaceUpdateService', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('checks on start and every 30 minutes until close', async () => {
    jest.useFakeTimers();
    const { service, updater } = createService([TARGETS[0]]);

    service.start();
    await flush();
    expect(updater.requests).toHaveLength(1);

    jest.advanceTimersByTime(UPDATE_INTERVAL_MS);
    await flush();
    expect(updater.requests).toHaveLength(2);

    await service.close();
    jest.advanceTimersByTime(UPDATE_INTERVAL_MS * 2);
    await flush();
    expect(updater.requests).toHaveLength(2);
  });

  it('does nothing without targets, then works when a clone completes', async () => {
    const { service, updater, setTargets } = createService([]);
    expect(service.updateNow()).toMatchObject({ available: false, updating: false });
    expect(updater.requests).toHaveLength(0);

    setTargets(TARGETS);
    expect(service.updateNow()).toMatchObject({ available: true, updating: true });
    await flush();
    expect(updater.requests).toHaveLength(2);
    expect(service.getStatus().lastUpdatedAt).not.toBeNull();
  });

  it('does not overlap runs', async () => {
    const { service, updater } = createService([TARGETS[0]]);
    let finish: (outcome: RepoUpdateOutcome) => void = () => {};
    updater.handler = () =>
      new Promise((resolve) => {
        finish = resolve;
      });

    service.updateNow();
    service.updateNow();
    expect(updater.requests).toHaveLength(1);
    finish({ state: 'updated' });
    await flush();
    expect(service.getStatus().updating).toBe(false);

    service.updateNow();
    expect(updater.requests).toHaveLength(2);
  });

  it('holds the file step until the chat turn ends', async () => {
    const { service, updater, gate } = createService([TARGETS[0]]);
    const moveFiles = jest.fn(async (): Promise<RepoUpdateOutcome> => ({ state: 'updated' }));
    updater.handler = (request) => request.runFileStep(moveFiles);
    await gate.beginTurn('run-1');

    service.updateNow();
    await flush();
    expect(moveFiles).not.toHaveBeenCalled();
    expect(service.getStatus()).toMatchObject({ updating: true, waitingForChat: true });

    gate.endTurn('run-1');
    await flush();
    expect(moveFiles).toHaveBeenCalledTimes(1);
    expect(service.getStatus()).toMatchObject({ updating: false, waitingForChat: false });
  });

  it('continues with the next repo after a failure and never throws', async () => {
    const { service, updater, log } = createService();
    updater.handler = async ({ target }) => {
      if (target.repoId === 'r1') throw new Error('git did not start');
      return { state: 'current' };
    };

    service.updateNow();
    await flush();

    const status = service.getStatus();
    expect(status.repos.map((repo) => repo.state)).toEqual(['failed', 'current']);
    expect(status.repos[0].message).not.toContain('git did not start');
    expect(status.lastUpdatedAt).toBeNull();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('git did not start'));
  });

  it('reset stops the run and drops its results', async () => {
    const { service, updater, gate } = createService([TARGETS[0]]);
    const moveFiles = jest.fn(async (): Promise<RepoUpdateOutcome> => ({ state: 'updated' }));
    updater.handler = (request) => request.runFileStep(moveFiles);
    await gate.beginTurn('run-1');
    service.updateNow();
    await flush();

    service.reset();
    await flush();
    gate.endTurn('run-1');
    await flush();

    expect(moveFiles).not.toHaveBeenCalled();
    expect(service.getStatus()).toMatchObject({ updating: false, lastUpdatedAt: null, repos: [] });
  });
});

describe('ChatFileGate', () => {
  it('makes a new turn wait for a running file step', async () => {
    const gate = new ChatFileGate();
    let finish: () => void = () => {};
    const step = gate.runFileStep(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      new AbortController().signal,
    );
    let started = false;
    const turn = gate.beginTurn('run-1').then(() => {
      started = true;
    });

    await flush();
    expect(started).toBe(false);
    finish();
    await step;
    await turn;
    expect(started).toBe(true);
  });

  it('starts the turn after the time limit', async () => {
    const gate = new ChatFileGate(10);
    void gate.runFileStep(() => new Promise<void>(() => {}), new AbortController().signal);
    await expect(gate.beginTurn('run-1')).resolves.toBeUndefined();
  });

  it('releases a waiting file step when the agent worker stops', async () => {
    const gate = new ChatFileGate();
    await gate.beginTurn('run-1');
    const work = jest.fn(async () => {});
    const step = gate.runFileStep(work, new AbortController().signal);
    gate.endAllTurns();
    await step;
    expect(work).toHaveBeenCalledTimes(1);
  });
});
