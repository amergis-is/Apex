/**
 * A cost at which Apex tells the person who started a run. It is a notice only and never stops a run.
 */
import { and, eq, gt, isNotNull, isNull, or } from 'drizzle-orm';
import { db } from '../db/drizzle';
import { playbookDefinitions, playbookDefinitionVersions, playbookRuns } from '../db/schema';
import { createNotification } from './notificationService';
import { getPlaybookRunUsageRollup } from './playbookRunUsageService';
import { listMutedUserIds } from './playbookSubscriptionService';

const MAX_WARNING_USD = 100_000;
/** Cloud agent usage can arrive after a run ends, so an ended run is checked for a while. */
const ENDED_RUN_WINDOW_MS = 2 * 60 * 60 * 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PlaybookCostWarningError extends Error {
  constructor(message: string, readonly status: 400 | 404) {
    super(message);
    this.name = 'PlaybookCostWarningError';
  }
}

function definitionFilter(input: { project: string; definitionId: string }) {
  // A malformed id is a missing definition, not a database error.
  if (!UUID_PATTERN.test(input.definitionId)) {
    throw new PlaybookCostWarningError('Playbook not found in this project.', 404);
  }
  return and(eq(playbookDefinitions.id, input.definitionId), eq(playbookDefinitions.project, input.project));
}

function toWarning(row: { costWarningUsd: string | null } | undefined): { costWarningUsd: number | null } {
  if (!row) throw new PlaybookCostWarningError('Playbook not found in this project.', 404);
  return { costWarningUsd: row.costWarningUsd === null ? null : Number(row.costWarningUsd) };
}

export async function getPlaybookCostWarning(input: { project: string; definitionId: string }) {
  const [row] = await db.select({ costWarningUsd: playbookDefinitions.costWarningUsd })
    .from(playbookDefinitions)
    .where(definitionFilter(input));
  return toWarning(row);
}

/** Null removes the warning. */
export async function setPlaybookCostWarning(input: {
  project: string;
  definitionId: string;
  costWarningUsd: unknown;
}) {
  const value = input.costWarningUsd;
  if (value !== null && (typeof value !== 'number' || !(value >= 0.01) || value > MAX_WARNING_USD)) {
    throw new PlaybookCostWarningError(`costWarningUsd must be null or a number from 0.01 to ${MAX_WARNING_USD}.`, 400);
  }
  const [row] = await db.update(playbookDefinitions)
    .set({ costWarningUsd: value === null ? null : value.toFixed(2) })
    .where(definitionFilter(input))
    .returning({ costWarningUsd: playbookDefinitions.costWarningUsd });
  return toWarning(row);
}

/** Warns once for each run above its value. Never throws, so it cannot stop the sweep. */
export async function warnCostlyRuns(now: Date): Promise<number> {
  let warned = 0;
  try {
    const candidates = await db.select({
      runId: playbookRuns.id,
      project: playbookRuns.project,
      initiatorUserId: playbookRuns.initiatorUserId,
      definitionId: playbookDefinitions.id,
      name: playbookDefinitions.name,
      limit: playbookDefinitions.costWarningUsd,
    })
      .from(playbookRuns)
      .innerJoin(playbookDefinitionVersions, eq(playbookDefinitionVersions.id, playbookRuns.definitionVersionId))
      .innerJoin(playbookDefinitions, eq(playbookDefinitions.id, playbookDefinitionVersions.definitionId))
      .where(and(
        isNotNull(playbookDefinitions.costWarningUsd),
        isNull(playbookRuns.costWarnedAt),
        or(
          isNull(playbookRuns.completedAt),
          gt(playbookRuns.completedAt, new Date(now.getTime() - ENDED_RUN_WINDOW_MS).toISOString()),
        ),
      ));
    for (const run of candidates) {
      try {
        const usage = await getPlaybookRunUsageRollup(run.project, run.runId);
        if (!usage || usage.costUsd < Number(run.limit)) continue;
        // The claim decides which process sends the notice.
        const claimed = await db.update(playbookRuns)
          .set({ costWarnedAt: now.toISOString() })
          .where(and(eq(playbookRuns.id, run.runId), isNull(playbookRuns.costWarnedAt)))
          .returning({ id: playbookRuns.id });
        if (claimed.length === 0) continue;
        warned += 1;
        if ((await listMutedUserIds(run.definitionId, [run.initiatorUserId])).size > 0) continue;
        await createNotification(
          run.initiatorUserId,
          {
            type: 'playbook-update',
            title: `Playbook run cost: ${run.name}`,
            body: `This run has a recorded cost of $${usage.costUsd.toFixed(2)}. The warning value is $${Number(run.limit).toFixed(2)}. The run was not stopped.`,
            link: `/playbooks/runs/${run.runId}`,
          },
          { dedupeKey: `playbook-cost-warning:${run.runId}` },
        );
      } catch (error) {
        console.warn(`[playbook] cost warning failed for run ${run.runId}:`, error);
      }
    }
  } catch (error) {
    console.warn('[playbook] could not check run costs:', error);
  }
  return warned;
}
