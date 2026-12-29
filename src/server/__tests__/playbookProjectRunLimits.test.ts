/**
 * Part 4 item #12: per-project Playbook concurrency overrides.
 *
 * The database is mocked. The reader returns the override row the query would find.
 */
const mockInsert = jest.fn();
const mockOnConflictDoUpdate = jest.fn();
const mockValues = jest.fn();

jest.mock('../db/drizzle', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => [],
        }),
      }),
    }),
    insert: (...args: unknown[]) => mockInsert(...args),
  },
}));

// The usage counts need multi-step queries. These tests check limits, not counts.
jest.mock('../services/playbookGuardService', () => ({
  ...jest.requireActual('../services/playbookGuardService'),
  loadRunCapacityCounts: async () => ({ transitioning: 0, aiParked: 0, humanParked: 0, queued: 0 }),
}));

import { PLAYBOOK_GUARD_LIMITS } from '../../shared/types/playbook';
import {
  admissionFor,
  humanParkRefused,
  loadProjectRunLimits,
  type RunCapacityCounts,
} from '../services/playbookGuardService';
import {
  parsePlaybookRunLimits,
  PlaybookRunLimitsError,
  updatePlaybookRunLimits,
} from '../services/playbookRunLimitsService';

const EMPTY: RunCapacityCounts = { transitioning: 0, aiParked: 0, humanParked: 0, queued: 0 };

/** A reader whose select resolves to the given rows, as the override query would. */
function readerReturning(rows: unknown[]) {
  return {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => rows,
        }),
      }),
    }),
  } as never;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockInsert.mockReturnValue({ values: mockValues });
  mockValues.mockReturnValue({ onConflictDoUpdate: mockOnConflictDoUpdate });
  mockOnConflictDoUpdate.mockResolvedValue(undefined);
});

describe('parsePlaybookRunLimits', () => {
  it('uses the built-in values for an empty body', () => {
    expect(parsePlaybookRunLimits({})).toEqual({
      maxActiveExecutionRuns: PLAYBOOK_GUARD_LIMITS.maxActiveExecutionRunsPerProject,
      maxHumanWaitingRuns: PLAYBOOK_GUARD_LIMITS.maxHumanWaitingRunsPerProject,
      maxQueuedRuns: PLAYBOOK_GUARD_LIMITS.maxQueuedRunsPerProject,
    });
  });

  it('accepts values at both ends of each range', () => {
    expect(
      parsePlaybookRunLimits({ maxActiveExecutionRuns: 1, maxHumanWaitingRuns: 5, maxQueuedRuns: 1 }),
    ).toEqual({ maxActiveExecutionRuns: 1, maxHumanWaitingRuns: 5, maxQueuedRuns: 1 });
    expect(
      parsePlaybookRunLimits({ maxActiveExecutionRuns: 100, maxHumanWaitingRuns: 500, maxQueuedRuns: 500 }),
    ).toEqual({ maxActiveExecutionRuns: 100, maxHumanWaitingRuns: 500, maxQueuedRuns: 500 });
  });

  it.each([
    ['maxActiveExecutionRuns', 0],
    ['maxActiveExecutionRuns', 101],
    ['maxHumanWaitingRuns', 4],
    ['maxHumanWaitingRuns', 501],
    ['maxQueuedRuns', 501],
    ['maxQueuedRuns', 2.5],
    ['maxActiveExecutionRuns', '20'],
  ])('refuses %s = %p', (field, value) => {
    expect(() => parsePlaybookRunLimits({ [field]: value })).toThrow(PlaybookRunLimitsError);
  });

  it('refuses a body that is not an object', () => {
    expect(() => parsePlaybookRunLimits(null)).toThrow(PlaybookRunLimitsError);
    expect(() => parsePlaybookRunLimits([])).toThrow(PlaybookRunLimitsError);
    expect(() => parsePlaybookRunLimits('limits')).toThrow(PlaybookRunLimitsError);
  });
});

describe('loadProjectRunLimits', () => {
  it('returns the built-in limits when the project has no override row', async () => {
    const limits = await loadProjectRunLimits(readerReturning([]), 'Apex');

    expect(limits).toEqual(PLAYBOOK_GUARD_LIMITS);
  });

  it('applies the override row on top of the built-in limits', async () => {
    const limits = await loadProjectRunLimits(
      readerReturning([{ maxActiveExecutionRuns: 40, maxHumanWaitingRuns: 150, maxQueuedRuns: 75 }]),
      'Apex',
    );

    expect(limits.maxActiveExecutionRunsPerProject).toBe(40);
    expect(limits.maxHumanWaitingRunsPerProject).toBe(150);
    expect(limits.maxQueuedRunsPerProject).toBe(75);
  });

  it('never overrides the transitioning cap, which protects database connections', async () => {
    const limits = await loadProjectRunLimits(
      readerReturning([{ maxActiveExecutionRuns: 40, maxHumanWaitingRuns: 150, maxQueuedRuns: 75 }]),
      'Apex',
    );

    expect(limits.maxTransitioningRunsPerProject).toBe(PLAYBOOK_GUARD_LIMITS.maxTransitioningRunsPerProject);
  });
});

describe('overrides change admission', () => {
  it('queues a start once the built-in active cap is full', () => {
    const full = { ...EMPTY, aiParked: PLAYBOOK_GUARD_LIMITS.maxActiveExecutionRunsPerProject };
    expect(admissionFor(full)).toBe('queued');
  });

  it('lets a start run when a raised active cap has room', () => {
    const full = { ...EMPTY, aiParked: PLAYBOOK_GUARD_LIMITS.maxActiveExecutionRunsPerProject };
    expect(admissionFor(full, { ...PLAYBOOK_GUARD_LIMITS, maxActiveExecutionRunsPerProject: 40 })).toBe(
      'running',
    );
  });

  it('refuses a human park at a lowered ceiling', () => {
    const counts = { ...EMPTY, humanParked: 10 };
    expect(humanParkRefused(counts, { ...PLAYBOOK_GUARD_LIMITS, maxHumanWaitingRunsPerProject: 10 })).toBe(true);
    expect(humanParkRefused(counts, PLAYBOOK_GUARD_LIMITS)).toBe(false);
  });
});

describe('updatePlaybookRunLimits', () => {
  it('writes the validated limits and the actor, as one upsert', async () => {
    await updatePlaybookRunLimits({
      project: 'Apex',
      actorUserId: 'admin-1',
      body: { maxActiveExecutionRuns: 30 },
    });

    expect(mockValues).toHaveBeenCalledWith(
      expect.objectContaining({
        project: 'Apex',
        maxActiveExecutionRuns: 30,
        maxHumanWaitingRuns: PLAYBOOK_GUARD_LIMITS.maxHumanWaitingRunsPerProject,
        maxQueuedRuns: PLAYBOOK_GUARD_LIMITS.maxQueuedRunsPerProject,
        updatedBy: 'admin-1',
      }),
    );
    expect(mockOnConflictDoUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        set: expect.objectContaining({ maxActiveExecutionRuns: 30, updatedBy: 'admin-1' }),
      }),
    );
  });

  it('writes nothing when the body is out of range', async () => {
    await expect(
      updatePlaybookRunLimits({ project: 'Apex', actorUserId: 'admin-1', body: { maxQueuedRuns: 0 } }),
    ).rejects.toThrow(PlaybookRunLimitsError);

    expect(mockInsert).not.toHaveBeenCalled();
  });
});
