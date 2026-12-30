const mockGetRun = jest.fn();
const mockReadChecks = jest.fn();
jest.mock('../services/playbookRunProjectionService', () => ({ getRun: (...a: unknown[]) => mockGetRun(...a) }));
jest.mock('../services/githubConnectorOperations', () => ({
  readPullRequestChecks: (...a: unknown[]) => mockReadChecks(...a),
}));

import { getPlaybookRunStatusNotes } from '../services/playbookRunStatusNotesService';

const pullRequestUrl = 'https://github.com/acme/api/pull/9';
const headSha = 'b'.repeat(40);
const evidence = {
  id: 'evidence', status: 'completed', outputInline: { headSha },
  inputInline: { integration: 'github', operation: 'get-pull-request-review-input', parameters: { pullRequestUrl } },
};

describe('getPlaybookRunStatusNotes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGetRun.mockResolvedValue({ steps: [
      evidence,
      { ...evidence, id: 'live', status: 'running' },
      { ...evidence, id: 'other', inputInline: { ...evidence.inputInline, operation: 'get-pull-request' } },
      { id: 'plain', status: 'completed', inputInline: null, outputInline: null },
    ] });
  });

  it('reads the checks again for the commit that the step recorded', async () => {
    mockReadChecks.mockResolvedValue({ total: 3, passed: 3, failed: 0, pending: 0 });
    expect(await getPlaybookRunStatusNotes('Apex', 'run-1')).toEqual([
      { stepRunId: 'evidence', text: 'CI checks: 3 of 3 passed.', attention: false, pending: false },
    ]);
    expect(mockReadChecks.mock.calls).toEqual([[{ project: 'Apex', pullRequestUrl, headSha }]]);
  });

  it('leaves the recorded note in place when GitHub cannot be read', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockReadChecks.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('GitHub answered 500'));
    expect(await getPlaybookRunStatusNotes('Apex', 'run-1')).toEqual([]);
    expect(await getPlaybookRunStatusNotes('Apex', 'run-1')).toEqual([]);
    warn.mockRestore();
  });

  it('is null for a run outside the project', async () => {
    mockGetRun.mockResolvedValue(null);
    expect(await getPlaybookRunStatusNotes('Apex', 'run-1')).toBeNull();
  });
});
