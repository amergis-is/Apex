import { pullRequestCheckStatus } from '../services/playbookSteps/pullRequestCheckStatus';

const status = (total: number, passed: number, failed = 0, pending = 0) =>
  pullRequestCheckStatus({ total, passed, failed, pending });

describe('pullRequestCheckStatus', () => {
  it('does not say that no CI ran when GitHub has no results yet', () => {
    expect(status(0, 0)).toEqual({
      text: 'CI has not reported on this pull request yet.', attention: true, pending: true,
    });
  });

  it('counts the checks', () => {
    expect(status(4, 4)).toEqual({ text: 'CI checks: 4 of 4 passed.', attention: false, pending: false });
    expect(status(5, 2, 1, 1)).toEqual({
      text: 'CI checks: 2 of 4 passed, 1 failed, 1 still running, 1 skipped or neutral.', attention: true, pending: true,
    });
  });

  it('does not ask for attention because a check was skipped', () => {
    expect(status(5, 4)).toEqual({
      text: 'CI checks: 4 of 4 passed, 1 skipped or neutral.', attention: false, pending: false,
    });
    expect(status(2, 0)?.attention).toBe(true);
  });

  it('does not claim a result it cannot read', () => {
    expect(pullRequestCheckStatus(null)?.text).toBe('Apex could not read the CI checks of this pull request.');
    expect(pullRequestCheckStatus({ total: 1 })).toBeNull();
  });
});
