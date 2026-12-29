jest.mock('../services/playbookSteps/stepRuns', () => ({}));
jest.mock('../services/playbookConnectorHandlers', () => ({ playbookConnectorHandler: jest.fn() }));

import { pullRequestCheckSummary } from '../services/playbookSteps/connectorAdapter';

const summary = (checksSummary: unknown) => pullRequestCheckSummary(JSON.stringify({ checksSummary }));

describe('pullRequestCheckSummary', () => {
  it('says when no checks ran', () => {
    expect(summary({ total: 0, passed: 0, failed: 0, pending: 0 })).toBe('No CI checks ran on this pull request.');
  });

  it('counts the checks', () => {
    expect(summary({ total: 4, passed: 4, failed: 0, pending: 0 })).toBe('CI checks: 4 of 4 passed.');
    expect(summary({ total: 5, passed: 2, failed: 1, pending: 1 }))
      .toBe('CI checks: 2 of 5 passed, 1 failed, 1 still running, 1 skipped or neutral.');
  });

  it('does not claim a result it cannot read', () => {
    expect(summary(null)).toBe('Apex could not read the CI checks of this pull request.');
    expect(pullRequestCheckSummary('not json')).toBeNull();
  });
});
