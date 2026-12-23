/**
 * Per-step counts for one Playbook's interactive dashboard canvas (Wave 3, item #11).
 *
 * Open step runs count at any age, so a gate parked for a week still shows as waiting. Finished
 * step runs count only inside the window. Every query joins to the project, so a definition that
 * belongs to another project returns empty counts rather than its numbers.
 *
 * The failed-run list reads at most `MAX_FAILED_ROWS` rows across all steps, newest first. On a busy
 * definition, older failures can fall outside the list. The counts are not affected.
 */
import { and, desc, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { db } from '../db/drizzle';
import {
  playbookDefinitionVersions,
  playbookRuns,
  playbookStepRuns,
} from '../db/schema';
import {
  PLAYBOOK_STEP_RUN_OPEN_STATUSES,
  type PlaybookStepRunStatus,
} from '../../shared/types/playbook';
import type {
  PlaybookNodeTelemetry,
  PlaybookStepTelemetry,
} from '../../shared/types/playbookTelemetry';

export const STEP_TELEMETRY_DEFAULT_DAYS = 14;
export const STEP_TELEMETRY_MAX_DAYS = 90;
const MAX_RUN_IDS_PER_LIST = 20;
const MAX_FAILED_ROWS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

const FAILED_STATUSES: PlaybookStepRunStatus[] = [
  'failed',
  'failed_retryable',
  'expired',
];

export function clampTelemetryDays(days: number | undefined): number {
  if (days === undefined || !Number.isFinite(days) || days < 1)
    return STEP_TELEMETRY_DEFAULT_DAYS;
  return Math.min(Math.floor(days), STEP_TELEMETRY_MAX_DAYS);
}

function emptyNode(): PlaybookNodeTelemetry {
  return {
    runningCount: 0,
    waitingCount: 0,
    finishedCount: 0,
    failedCount: 0,
    medianDurationMs: null,
    activeRunIds: [],
    failedRunIds: [],
  };
}

function addRunId(list: string[], runId: string): void {
  if (list.length < MAX_RUN_IDS_PER_LIST && !list.includes(runId))
    list.push(runId);
}

export interface StepTelemetryInput {
  project: string;
  definitionId: string;
  days?: number;
  /** Injected by tests. Defaults to the current time. */
  now?: Date;
}

export async function getDefinitionStepTelemetry(
  input: StepTelemetryInput
): Promise<PlaybookStepTelemetry> {
  const days = clampTelemetryDays(input.days);
  const windowStart = new Date(
    (input.now ?? new Date()).getTime() - days * DAY_MS
  ).toISOString();
  const scope = and(
    eq(playbookRuns.project, input.project),
    eq(playbookDefinitionVersions.definitionId, input.definitionId)
  );
  const inWindow = gte(playbookStepRuns.createdAt, windowStart);

  const [counts, activeRows, failedRows] = await Promise.all([
    db
      .select({
        stepId: playbookStepRuns.stepId,
        runningCount:
          sql<number>`count(*) filter (where ${playbookStepRuns.status} in ('pending', 'running'))`.mapWith(
            Number
          ),
        waitingCount:
          sql<number>`count(*) filter (where ${playbookStepRuns.status} = 'suspended')`.mapWith(
            Number
          ),
        finishedCount:
          sql<number>`count(*) filter (where ${playbookStepRuns.status} in ('completed', 'failed', 'failed_retryable', 'expired') and ${inWindow})`.mapWith(
            Number
          ),
        failedCount:
          sql<number>`count(*) filter (where ${playbookStepRuns.status} in ('failed', 'failed_retryable', 'expired') and ${inWindow})`.mapWith(
            Number
          ),
        medianDurationMs: sql<
          number | null
        >`percentile_cont(0.5) within group (order by extract(epoch from (${playbookStepRuns.completedAt} - ${playbookStepRuns.startedAt}))::float8 * 1000) filter (where ${playbookStepRuns.status} = 'completed' and ${playbookStepRuns.startedAt} is not null and ${playbookStepRuns.completedAt} is not null and ${inWindow})`,
      })
      .from(playbookStepRuns)
      .innerJoin(playbookRuns, eq(playbookStepRuns.runId, playbookRuns.id))
      .innerJoin(
        playbookDefinitionVersions,
        eq(playbookRuns.definitionVersionId, playbookDefinitionVersions.id)
      )
      .where(
        and(
          scope,
          or(
            inArray(playbookStepRuns.status, [
              ...PLAYBOOK_STEP_RUN_OPEN_STATUSES,
            ]),
            inWindow
          )
        )
      )
      .groupBy(playbookStepRuns.stepId),

    db
      .select({
        stepId: playbookStepRuns.stepId,
        runId: playbookStepRuns.runId,
      })
      .from(playbookStepRuns)
      .innerJoin(playbookRuns, eq(playbookStepRuns.runId, playbookRuns.id))
      .innerJoin(
        playbookDefinitionVersions,
        eq(playbookRuns.definitionVersionId, playbookDefinitionVersions.id)
      )
      .where(
        and(
          scope,
          inArray(playbookStepRuns.status, [...PLAYBOOK_STEP_RUN_OPEN_STATUSES])
        )
      )
      .orderBy(desc(playbookStepRuns.createdAt)),

    db
      .select({
        stepId: playbookStepRuns.stepId,
        runId: playbookStepRuns.runId,
      })
      .from(playbookStepRuns)
      .innerJoin(playbookRuns, eq(playbookStepRuns.runId, playbookRuns.id))
      .innerJoin(
        playbookDefinitionVersions,
        eq(playbookRuns.definitionVersionId, playbookDefinitionVersions.id)
      )
      .where(
        and(scope, inArray(playbookStepRuns.status, FAILED_STATUSES), inWindow)
      )
      .orderBy(desc(playbookStepRuns.createdAt))
      .limit(MAX_FAILED_ROWS),
  ]);

  const nodes: Record<string, PlaybookNodeTelemetry> = {};
  const nodeFor = (stepId: string): PlaybookNodeTelemetry => {
    nodes[stepId] ??= emptyNode();
    return nodes[stepId];
  };

  for (const row of counts) {
    const node = nodeFor(row.stepId);
    node.runningCount = row.runningCount;
    node.waitingCount = row.waitingCount;
    node.finishedCount = row.finishedCount;
    node.failedCount = row.failedCount;
    node.medianDurationMs =
      row.medianDurationMs === null ? null : Number(row.medianDurationMs);
  }
  for (const row of activeRows)
    addRunId(nodeFor(row.stepId).activeRunIds, row.runId);
  for (const row of failedRows)
    addRunId(nodeFor(row.stepId).failedRunIds, row.runId);

  return { days, windowStart, nodes };
}
