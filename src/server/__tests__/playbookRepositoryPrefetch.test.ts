const getSkillConfig = jest.fn();
const readRemoteBranchTip = jest.fn();
const listDir = jest.fn();
const readerOptions = jest.fn();
const resolveRepoReadServiceUrl = jest.fn();

jest.mock('../services/projectSettingsService', () => ({
  getSkillConfig: (...a: unknown[]) => getSkillConfig(...a),
}));
jest.mock('../services/repoCacheService', () => ({
  readRemoteBranchTip: (...a: unknown[]) => readRemoteBranchTip(...a),
}));
jest.mock('../services/repoRead/repoServiceReader', () => ({
  resolveRepoReadServiceUrl: () => resolveRepoReadServiceUrl(),
  RepoServiceReader: class {
    constructor(options: unknown) {
      readerOptions(options);
    }
    listDir(path: string) {
      return listDir(path);
    }
  },
}));

import type { PlaybookGraph } from '../../shared/types/playbook';
import { REPO_SYNCING_MESSAGE } from '../services/repoRead/mirrorHydration';
import { prefetchPlaybookRepository } from '../services/playbookSteps/repositoryPrefetch';
import { RepoReaderError } from '../services/repoReader';

const SHA = 'a'.repeat(40);

function graph(stepType: string): PlaybookGraph {
  return { nodes: [{ id: 'one', stepType, config: {} }], edges: [] } as unknown as PlaybookGraph;
}

let warn: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  resolveRepoReadServiceUrl.mockReturnValue('http://repo-read');
  getSkillConfig.mockResolvedValue({
    skillRepo: 'amergis-is/Apex', skillBranch: 'main', skillProvider: 'github',
  });
  readRemoteBranchTip.mockResolvedValue(SHA);
  listDir.mockResolvedValue([]);
});

afterEach(() => warn.mockRestore());

describe('prefetchPlaybookRepository', () => {
  it('asks the read service for the latest commit on the project branch', async () => {
    await prefetchPlaybookRepository({ project: 'Apex', graph: graph('cursor-agent') });

    expect(readerOptions).toHaveBeenCalledWith({
      baseUrl: 'http://repo-read',
      identity: { provider: 'github', project: 'Apex', repo: 'amergis-is/Apex', sha: SHA },
    });
    expect(listDir).toHaveBeenCalledTimes(1);
  });

  it('is quiet when the read service starts to fetch the commit', async () => {
    listDir.mockRejectedValue(new RepoReaderError('LOCAL_READ_UNAVAILABLE', REPO_SYNCING_MESSAGE, true));

    await prefetchPlaybookRepository({ project: 'Apex', graph: graph('cursor-agent') });

    expect(warn).not.toHaveBeenCalled();
  });

  it('never throws, and hides credentials in what it logs', async () => {
    readRemoteBranchTip.mockRejectedValue(new Error('fatal: https://x:secret@github.com/a/b not found'));

    await expect(
      prefetchPlaybookRepository({ project: 'Apex', graph: graph('cursor-agent') }),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).not.toContain('secret');
  });

  it('does nothing without an agent step, a read service, or a repository', async () => {
    await prefetchPlaybookRepository({ project: 'Apex', graph: graph('approval-gate') });
    resolveRepoReadServiceUrl.mockReturnValueOnce(undefined);
    await prefetchPlaybookRepository({ project: 'Apex', graph: graph('cursor-agent') });
    getSkillConfig.mockResolvedValue(null);
    await prefetchPlaybookRepository({ project: 'Apex', graph: graph('cursor-agent') });

    expect(readRemoteBranchTip).not.toHaveBeenCalled();
    expect(listDir).not.toHaveBeenCalled();
  });
});
