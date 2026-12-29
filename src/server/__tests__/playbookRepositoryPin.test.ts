const readRemoteBranchTip = jest.fn();
const readRemoteDefaultBranchTip = jest.fn();
jest.mock('../services/repoCacheService', () => ({
  readRemoteBranchTip: (...a: unknown[]) => readRemoteBranchTip(...a),
  readRemoteDefaultBranchTip: (...a: unknown[]) => readRemoteDefaultBranchTip(...a),
}));

import { resolvePlaybookRepositoryPin } from '../services/playbookSteps/repositoryPin';

const repository = {
  provider: 'ado' as const,
  project: 'MaxView',
  repo: 'MaxView',
  branch: 'skill/deleted',
};
const TIP = 'a'.repeat(40);
const DEFAULT_TIP = 'b'.repeat(40);

describe('resolvePlaybookRepositoryPin', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => jest.restoreAllMocks());

  it('keeps the commit turn preparation already found', async () => {
    await expect(resolvePlaybookRepositoryPin(repository, TIP)).resolves.toEqual({ groundedSha: TIP });
    expect(readRemoteBranchTip).not.toHaveBeenCalled();
  });

  it('reads the configured branch when preparation found no commit', async () => {
    readRemoteBranchTip.mockResolvedValue(TIP);

    await expect(resolvePlaybookRepositoryPin(repository, undefined)).resolves.toEqual({ groundedSha: TIP });
    expect(readRemoteDefaultBranchTip).not.toHaveBeenCalled();
  });

  it('reads the default branch and says so when the configured branch was deleted', async () => {
    readRemoteBranchTip.mockResolvedValue(null);
    readRemoteDefaultBranchTip.mockResolvedValue({ branch: 'development', sha: DEFAULT_TIP });

    const pin = await resolvePlaybookRepositoryPin(repository, undefined);

    expect(pin.groundedSha).toBe(DEFAULT_TIP);
    expect(pin.promptNote).toContain('"skill/deleted"');
    expect(pin.promptNote).toContain(`"development" at commit ${DEFAULT_TIP}`);
  });

  it('names the setting to fix when no branch can be read', async () => {
    readRemoteBranchTip.mockResolvedValue(null);
    readRemoteDefaultBranchTip.mockResolvedValue(null);

    await expect(resolvePlaybookRepositoryPin(repository, undefined)).rejects.toThrow(
      /"skill\/deleted" does not exist.*Skill Branch in Project Settings/,
    );
  });

  it('asks for a retry, without the git output, when the remote cannot be reached', async () => {
    readRemoteBranchTip.mockRejectedValue(new Error('ls-remote timed out'));

    const attempt = resolvePlaybookRepositoryPin(repository, undefined);

    await expect(attempt).rejects.toThrow(/could not reach the repository "MaxView".*Retry the step/);
    await expect(attempt).rejects.not.toThrow(/ls-remote/);
  });
});
