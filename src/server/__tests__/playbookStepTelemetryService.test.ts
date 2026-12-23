/**
 * The telemetry query runs three selects in order: counts per step, open step runs, and recent
 * failed step runs. Each mocked select returns the next queued row set, so these tests check how
 * the rows become per-step numbers and run lists.
 */
const mockSelect = jest.fn();
jest.mock('../db/drizzle', () => ({
  db: { select: (...args: unknown[]) => mockSelect(...args) },
}));

import {
  clampTelemetryDays,
  getDefinitionStepTelemetry,
  STEP_TELEMETRY_DEFAULT_DAYS,
  STEP_TELEMETRY_MAX_DAYS,
} from '../services/playbookStepTelemetryService';

const queued: unknown[][] = [];

/** A drizzle query builder: every chain method returns it, and awaiting it yields the rows. */
function chain(rows: unknown[]) {
  const builder: Record<string, unknown> = {};
  for (const method of [
    'from',
    'innerJoin',
    'where',
    'groupBy',
    'orderBy',
    'limit',
  ]) {
    builder[method] = () => builder;
  }
  builder.then = (
    resolve: (value: unknown) => unknown,
    reject: (reason: unknown) => unknown
  ) => Promise.resolve(rows).then(resolve, reject);
  return builder;
}

function queueResults(counts: unknown[], active: unknown[], failed: unknown[]) {
  queued.length = 0;
  queued.push(counts, active, failed);
}

const NOW = new Date('2026-12-08T00:00:00.000Z');

beforeEach(() => {
  mockSelect.mockReset();
  mockSelect.mockImplementation(() => chain(queued.shift() ?? []));
});

describe('clampTelemetryDays', () => {
  it('uses the default for a missing or unusable value', () => {
    expect(clampTelemetryDays(undefined)).toBe(STEP_TELEMETRY_DEFAULT_DAYS);
    expect(clampTelemetryDays(Number.NaN)).toBe(STEP_TELEMETRY_DEFAULT_DAYS);
    expect(clampTelemetryDays(0)).toBe(STEP_TELEMETRY_DEFAULT_DAYS);
  });

  it('caps the window and drops fractions', () => {
    expect(clampTelemetryDays(500)).toBe(STEP_TELEMETRY_MAX_DAYS);
    expect(clampTelemetryDays(3.8)).toBe(3);
  });
});

describe('getDefinitionStepTelemetry', () => {
  it('returns no nodes when the definition has no step runs', async () => {
    queueResults([], [], []);

    const result = await getDefinitionStepTelemetry({
      project: 'Apex',
      definitionId: 'def-1',
      now: NOW,
    });

    expect(result).toEqual({
      days: 14,
      windowStart: '2026-11-24T00:00:00.000Z',
      nodes: {},
    });
    expect(mockSelect).toHaveBeenCalledTimes(3);
  });

  it('starts the window the requested number of days before now', async () => {
    queueResults([], [], []);

    const result = await getDefinitionStepTelemetry({
      project: 'Apex',
      definitionId: 'def-1',
      days: 7,
      now: NOW,
    });

    expect(result.days).toBe(7);
    expect(result.windowStart).toBe('2026-12-01T00:00:00.000Z');
  });

  it('maps the aggregate row to per-step counts and a numeric median', async () => {
    queueResults(
      [
        {
          stepId: 'investigate',
          runningCount: 2,
          waitingCount: 0,
          finishedCount: 4,
          failedCount: 1,
          medianDurationMs: 100_000,
        },
        {
          stepId: 'approve',
          runningCount: 0,
          waitingCount: 1,
          finishedCount: 0,
          failedCount: 0,
          medianDurationMs: null,
        },
      ],
      [],
      []
    );

    const result = await getDefinitionStepTelemetry({
      project: 'Apex',
      definitionId: 'def-1',
      now: NOW,
    });

    expect(result.nodes.investigate).toEqual({
      runningCount: 2,
      waitingCount: 0,
      finishedCount: 4,
      failedCount: 1,
      medianDurationMs: 100_000,
      activeRunIds: [],
      failedRunIds: [],
    });
    expect(result.nodes.approve.medianDurationMs).toBeNull();
    expect(result.nodes.approve.waitingCount).toBe(1);
  });

  it('lists each open and failed run once, newest first', async () => {
    queueResults(
      [],
      [
        { stepId: 'investigate', runId: 'run-new' },
        { stepId: 'investigate', runId: 'run-new' },
        { stepId: 'investigate', runId: 'run-old' },
      ],
      [
        { stepId: 'investigate', runId: 'run-failed' },
        { stepId: 'investigate', runId: 'run-failed' },
      ]
    );

    const result = await getDefinitionStepTelemetry({
      project: 'Apex',
      definitionId: 'def-1',
      now: NOW,
    });

    expect(result.nodes.investigate.activeRunIds).toEqual([
      'run-new',
      'run-old',
    ]);
    expect(result.nodes.investigate.failedRunIds).toEqual(['run-failed']);
  });

  it('caps each run list at 20 ids', async () => {
    const active = Array.from({ length: 25 }, (_, index) => ({
      stepId: 'investigate',
      runId: `run-${index}`,
    }));
    queueResults([], active, []);

    const result = await getDefinitionStepTelemetry({
      project: 'Apex',
      definitionId: 'def-1',
      now: NOW,
    });

    expect(result.nodes.investigate.activeRunIds).toHaveLength(20);
    expect(result.nodes.investigate.activeRunIds[0]).toBe('run-0');
  });

  it('creates a node for a step that only has run lists', async () => {
    queueResults([], [], [{ stepId: 'publish', runId: 'run-9' }]);

    const result = await getDefinitionStepTelemetry({
      project: 'Apex',
      definitionId: 'def-1',
      now: NOW,
    });

    expect(result.nodes.publish).toEqual({
      runningCount: 0,
      waitingCount: 0,
      finishedCount: 0,
      failedCount: 0,
      medianDurationMs: null,
      activeRunIds: [],
      failedRunIds: ['run-9'],
    });
  });
});
