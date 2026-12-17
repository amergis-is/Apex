/**
 * Run concurrency rules: which bucket a parked step counts toward, whether a new start runs or
 * waits, and whether a human park is refused. These are pure functions, so the tests need no
 * database. The queue itself (claim, drain, TTL) is covered by the integration suite.
 */
jest.mock('../db/drizzle', () => ({
  db: { select: jest.fn(), execute: jest.fn(), transaction: jest.fn() },
}));

import { PLAYBOOK_GUARD_LIMITS } from '../../shared/types/playbook';
import {
  admissionFor,
  hasFreeRunCapacity,
  humanParkRefused,
  parkedClassOf,
  type RunCapacityCounts,
} from '../services/playbookGuardService';

const EMPTY: RunCapacityCounts = { transitioning: 0, aiParked: 0, humanParked: 0, queued: 0 };

describe('parkedClassOf', () => {
  it('counts AI steps as AI parks, because they hold a worker slot', () => {
    expect(parkedClassOf('agent_run')).toBe('ai');
    expect(parkedClassOf('build')).toBe('ai');
  });

  it('counts steps that wait on a person as human parks', () => {
    expect(parkedClassOf('approval_gate')).toBe('human');
    expect(parkedClassOf('interview')).toBe('human');
    expect(parkedClassOf('interactive_agent')).toBe('human');
  });
});

describe('hasFreeRunCapacity', () => {
  it('has room in an empty project', () => {
    expect(hasFreeRunCapacity(EMPTY)).toBe(true);
  });

  it('has no room once running runs reach the transitioning cap', () => {
    const counts = { ...EMPTY, transitioning: PLAYBOOK_GUARD_LIMITS.maxTransitioningRunsPerProject };
    expect(hasFreeRunCapacity(counts)).toBe(false);
  });

  it('shares the active-execution cap between running runs and AI-parked runs', () => {
    const cap = PLAYBOOK_GUARD_LIMITS.maxActiveExecutionRunsPerProject;
    const transitioning = PLAYBOOK_GUARD_LIMITS.maxTransitioningRunsPerProject - 1;

    expect(
      hasFreeRunCapacity({ ...EMPTY, transitioning, aiParked: cap - transitioning - 1 })
    ).toBe(true);
    expect(hasFreeRunCapacity({ ...EMPTY, transitioning, aiParked: cap - transitioning })).toBe(
      false
    );
  });

  it('ignores human parks, which have their own ceiling', () => {
    const counts = { ...EMPTY, humanParked: PLAYBOOK_GUARD_LIMITS.maxHumanWaitingRunsPerProject - 1 };
    expect(hasFreeRunCapacity(counts)).toBe(true);
  });
});

describe('admissionFor', () => {
  it('runs a start immediately when there is room and nothing is queued', () => {
    expect(admissionFor(EMPTY)).toBe('running');
  });

  it('queues a start when the project is at capacity', () => {
    const full = { ...EMPTY, transitioning: PLAYBOOK_GUARD_LIMITS.maxTransitioningRunsPerProject };
    expect(admissionFor(full)).toBe('queued');
  });

  it('queues a start behind accepted runs, even when a slot is free', () => {
    // Starting ahead of a queued run would let a late arrival overtake it.
    expect(admissionFor({ ...EMPTY, queued: 1 })).toBe('queued');
  });
});

describe('humanParkRefused', () => {
  it('permits a human park below the ceiling', () => {
    const counts = { ...EMPTY, humanParked: PLAYBOOK_GUARD_LIMITS.maxHumanWaitingRunsPerProject - 1 };
    expect(humanParkRefused(counts)).toBe(false);
  });

  it('refuses a human park at the ceiling', () => {
    const counts = { ...EMPTY, humanParked: PLAYBOOK_GUARD_LIMITS.maxHumanWaitingRunsPerProject };
    expect(humanParkRefused(counts)).toBe(true);
  });
});
