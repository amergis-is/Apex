import type { PlaybookNodeTelemetry } from '../../../shared/types/playbookTelemetry';
import { failurePercent, telemetryBadges } from '../playbookStepTelemetry';

function node(
  overrides: Partial<PlaybookNodeTelemetry> = {}
): PlaybookNodeTelemetry {
  return {
    runningCount: 0,
    waitingCount: 0,
    finishedCount: 0,
    failedCount: 0,
    medianDurationMs: null,
    activeRunIds: [],
    failedRunIds: [],
    ...overrides,
  };
}

describe('failurePercent', () => {
  it('returns null when nothing finished', () => {
    expect(failurePercent(node())).toBeNull();
  });

  it('rounds the failed share of finished step runs', () => {
    expect(failurePercent(node({ finishedCount: 3, failedCount: 1 }))).toBe(33);
    expect(failurePercent(node({ finishedCount: 4, failedCount: 4 }))).toBe(
      100
    );
  });
});

describe('telemetryBadges', () => {
  it('returns no chips for a step with no activity', () => {
    expect(telemetryBadges(undefined, 14)).toEqual([]);
    expect(telemetryBadges(node(), 14)).toEqual([]);
  });

  it('shows running and waiting counts as separate chips', () => {
    const badges = telemetryBadges(
      node({ runningCount: 2, waitingCount: 1 }),
      14
    );
    expect(badges).toEqual([
      { key: 'running', text: '2 running', tone: 'active' },
      { key: 'waiting', text: '1 in progress', tone: 'waiting' },
    ]);
  });

  it('shows a failure chip with its basis only when a step failed', () => {
    const none = telemetryBadges(
      node({ finishedCount: 5, failedCount: 0 }),
      14
    );
    expect(none.find((badge) => badge.key === 'failures')).toBeUndefined();

    const some = telemetryBadges(
      node({ finishedCount: 4, failedCount: 1 }),
      14
    );
    expect(some.find((badge) => badge.key === 'failures')).toEqual({
      key: 'failures',
      text: '25% fail',
      tone: 'danger',
      title: '1 of 4 finished step runs failed in the last 14 days',
    });
  });
});
