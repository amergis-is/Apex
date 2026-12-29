/**
 * Two callers can advance one run at the same time. While the slower one is still checking, the
 * faster one can start the next step. The slower one must not resume that new, open step.
 */
const stepReads = jest.fn();
const resume = jest.fn();

const RUN = {
  status: 'running',
  project: 'Apex',
  initiatorUserId: 'user-1',
  graph: { nodes: [], edges: [] },
};

jest.mock('../db', () => ({ __esModule: true, default: { end: jest.fn(), on: jest.fn() } }));

/** Rows are newest first. A list can be awaited as it is, or cut with `limit`. */
jest.mock('../db/drizzle', () => {
  const stepRows = () => {
    const rows = stepReads() as unknown[];
    const query = Object.assign(Promise.resolve(rows), {
      limit: async (n: number) => rows.slice(0, n),
      orderBy: () => query,
    });
    return query;
  };
  return {
    db: {
      select: () => ({
        from: () => ({
          innerJoin: () => ({ where: () => ({ limit: async () => [RUN] }) }),
          where: stepRows,
        }),
      }),
    },
  };
});

jest.mock('../services/playbookEngine', () => ({ resume: (...a: unknown[]) => resume(...a) }));
jest.mock('../services/playbookSteps/issueSetExecution', () => ({
  isIssueSet: () => false,
  issueSetRowPredicate: jest.fn(),
}));
jest.mock('../services/playbookSteps/registry', () => ({ isApprovalGateStepType: () => false }));
jest.mock('../services/playbookSteps/repositoryPrefetch', () => ({
  prefetchPlaybookRepository: jest.fn(),
}));
jest.mock('../services/playbookRunService', () => ({ drainQueuedRunsAfterTerminal: jest.fn() }));
jest.mock('../services/playbookNotificationRuleService', () => ({
  dispatchPlaybookLifecycleNotifications: jest.fn(),
}));

import { advanceRun } from '../services/playbookAdvanceService';

const spec = { stepId: 'spec', status: 'completed', noLiveLease: true };
const plan = { stepId: 'plan', status: 'suspended', noLiveLease: false };

beforeEach(() => {
  stepReads.mockReset();
  resume.mockReset();
  resume.mockResolvedValue({ endedAs: 'deferred' });
});

describe('advanceRun without a step id', () => {
  it('resumes the step it checked, not one that another caller started meanwhile', async () => {
    stepReads.mockReturnValueOnce([spec]).mockReturnValue([plan, spec]);

    await advanceRun('run-1');

    expect(resume).toHaveBeenCalledTimes(1);
    expect(resume).toHaveBeenCalledWith(expect.objectContaining({ stepId: 'spec' }));
  });

  it('resumes nothing while the newest step is open', async () => {
    stepReads.mockReturnValue([plan, spec]);

    await expect(advanceRun('run-1')).resolves.toEqual({ advanced: false, reason: 'step-open' });
    expect(resume).not.toHaveBeenCalled();
  });
});
