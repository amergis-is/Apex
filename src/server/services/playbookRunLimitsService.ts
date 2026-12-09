/**
 * Per-project Playbook concurrency limits (Part 4 item #12). A Platform Admin sets an override for
 * a project. The limits are enforced in `playbookGuardService`. This file reads and writes them.
 */
import { eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { projectPlaybookLimits } from '../db/schema';
import { PLAYBOOK_GUARD_LIMITS } from '../../shared/types/playbook';
import {
  loadRunCapacityCounts,
  type RunCapacityCounts,
} from './playbookGuardService';

export interface PlaybookRunLimits {
  maxActiveExecutionRuns: number;
  maxHumanWaitingRuns: number;
  maxQueuedRuns: number;
}

/** Allowed values for each override. The database check constraints use the same ranges. */
export const PLAYBOOK_RUN_LIMIT_RANGES: Record<keyof PlaybookRunLimits, { min: number; max: number }> = {
  maxActiveExecutionRuns: { min: 1, max: 100 },
  maxHumanWaitingRuns: { min: 5, max: 500 },
  maxQueuedRuns: { min: 1, max: 500 },
};

export interface PlaybookRunLimitsView {
  project: string;
  /** The limits the engine uses now. */
  limits: PlaybookRunLimits;
  /** The built-in values, for comparison in the admin UI. */
  defaults: PlaybookRunLimits;
  /** True when a Platform Admin has saved an override for this project. */
  overridden: boolean;
  /** Runs counted against the limits right now. */
  usage: RunCapacityCounts;
  updatedBy: string | null;
  updatedAt: string | null;
}

/** A limits body that cannot be saved. The route answers with HTTP 400. */
export class PlaybookRunLimitsError extends Error {
  readonly status = 400 as const;

  constructor(message: string) {
    super(message);
    this.name = 'PlaybookRunLimitsError';
  }
}

const DEFAULT_LIMITS: PlaybookRunLimits = {
  maxActiveExecutionRuns: PLAYBOOK_GUARD_LIMITS.maxActiveExecutionRunsPerProject,
  maxHumanWaitingRuns: PLAYBOOK_GUARD_LIMITS.maxHumanWaitingRunsPerProject,
  maxQueuedRuns: PLAYBOOK_GUARD_LIMITS.maxQueuedRunsPerProject,
};

function readLimit(
  body: Record<string, unknown>,
  key: keyof PlaybookRunLimits,
): number {
  const value = body[key];
  // A missing or null field takes the built-in value, so PUT replaces every override at once.
  if (value === undefined || value === null) return DEFAULT_LIMITS[key];

  const { min, max } = PLAYBOOK_RUN_LIMIT_RANGES[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new PlaybookRunLimitsError(`${key} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

/** Checks a PUT body. Missing fields take the built-in values. Throws for any bad field. */
export function parsePlaybookRunLimits(body: unknown): PlaybookRunLimits {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new PlaybookRunLimitsError('The body must be an object with the limit fields.');
  }
  const record = body as Record<string, unknown>;
  return {
    maxActiveExecutionRuns: readLimit(record, 'maxActiveExecutionRuns'),
    maxHumanWaitingRuns: readLimit(record, 'maxHumanWaitingRuns'),
    maxQueuedRuns: readLimit(record, 'maxQueuedRuns'),
  };
}

export async function getPlaybookRunLimits(project: string): Promise<PlaybookRunLimitsView> {
  const [row] = await db
    .select()
    .from(projectPlaybookLimits)
    .where(eq(projectPlaybookLimits.project, project))
    .limit(1);
  const usage = await loadRunCapacityCounts(db, project);

  return {
    project,
    limits: row
      ? {
          maxActiveExecutionRuns: row.maxActiveExecutionRuns,
          maxHumanWaitingRuns: row.maxHumanWaitingRuns,
          maxQueuedRuns: row.maxQueuedRuns,
        }
      : DEFAULT_LIMITS,
    defaults: DEFAULT_LIMITS,
    overridden: row !== undefined,
    usage,
    updatedBy: row?.updatedBy ?? null,
    updatedAt: row?.updatedAt ?? null,
  };
}

export async function updatePlaybookRunLimits(input: {
  project: string;
  actorUserId: string;
  body: unknown;
}): Promise<PlaybookRunLimitsView> {
  const limits = parsePlaybookRunLimits(input.body);
  const now = new Date().toISOString();

  await db
    .insert(projectPlaybookLimits)
    .values({
      project: input.project,
      maxActiveExecutionRuns: limits.maxActiveExecutionRuns,
      maxHumanWaitingRuns: limits.maxHumanWaitingRuns,
      maxQueuedRuns: limits.maxQueuedRuns,
      updatedBy: input.actorUserId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: projectPlaybookLimits.project,
      set: {
        maxActiveExecutionRuns: limits.maxActiveExecutionRuns,
        maxHumanWaitingRuns: limits.maxHumanWaitingRuns,
        maxQueuedRuns: limits.maxQueuedRuns,
        updatedBy: input.actorUserId,
        updatedAt: now,
      },
    });

  return getPlaybookRunLimits(input.project);
}
