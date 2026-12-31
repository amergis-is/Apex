/**
 * Starting a Playbook run.
 *
 * The validation order is load-bearing rather than tidy. PBI-001's third criterion requires that a
 * definition with no published version produces **no run row at all** — not a row marked failed —
 * so the version check has to precede the insert. A run row that exists only to record its own
 * rejection would show up in the status view, count against the per-project active-run cap FEAT-005
 * adds, and have to be explained to whoever reads it. TBI-031's refused pins — deprecated,
 * archived, draft, another definition's version, or no stated reason — sit in the same position,
 * ahead of both the capacity check and the insert, for the same reason.
 *
 * The request returns as soon as the first step is enqueued, following the posture of
 * `backgroundWorkflowRouter.routeBackgroundWorkflow`: the caller gets a handle, the work proceeds
 * elsewhere. Nothing here waits on an agent turn, which is what keeps PBI-001's one-second budget
 * achievable regardless of how long the agent actually takes.
 */
import { and, asc, desc, eq, gte } from 'drizzle-orm';
import { db } from '../db/drizzle';
import {
  playbookDefinitions,
  playbookDefinitionVersions,
  playbookRuns,
} from '../db/schema';
import {
  admitRunStart,
  hasFreeRunCapacity,
  loadProjectRunLimits,
  loadRunCapacityCounts,
  lockProjectAdmission,
} from './playbookGuardService';
import { beginRun } from './playbookAdvanceService';
import { assertPlaybookSetup } from './playbookSteps/setupChecks';
import { playbookSpendPolicyService } from './playbookSpendPolicyService';
import {
  PLAYBOOK_GUARD_LIMITS,
  type PlaybookGraph,
  type StartRunRequest,
} from '../../shared/types/playbook';

export class PlaybookDefinitionNotFoundError extends Error {
  constructor(project: string, definitionId: string) {
    super(`No Playbook definition ${definitionId} in project ${project}.`);
    this.name = 'PlaybookDefinitionNotFoundError';
  }
}

export class PlaybookNoPublishedVersionError extends Error {
  constructor(definitionName: string) {
    super(
      `Playbook "${definitionName}" has no published version. ` +
        'Publish a version before starting a run.'
    );
    this.name = 'PlaybookNoPublishedVersionError';
  }
}

export class PlaybookEmptyGraphError extends Error {
  constructor(definitionName: string) {
    super(`The published version of Playbook "${definitionName}" has no steps to run.`);
    this.name = 'PlaybookEmptyGraphError';
  }
}

export class PlaybookVersionPinReasonRequiredError extends Error {
  constructor(versionId: string) {
    super(
      `Pinning version ${versionId} requires a documented reason. ` +
        'Send a non-blank versionPinReason, or omit definitionVersionId to run the current ' +
        'published version.'
    );
    this.name = 'PlaybookVersionPinReasonRequiredError';
  }
}

export class PlaybookVersionPinNotFoundError extends Error {
  constructor(project: string, definitionName: string, versionId: string) {
    super(
      `Version ${versionId} is not a version of Playbook "${definitionName}" in project ` +
        `${project}. Pin a version of this Playbook, or omit definitionVersionId to run the ` +
        'current published version.'
    );
    this.name = 'PlaybookVersionPinNotFoundError';
  }
}

export class PlaybookVersionPinNotPublishedError extends Error {
  constructor(definitionName: string, versionNumber: number, status: string) {
    super(
      `Version ${versionNumber} of Playbook "${definitionName}" is ${status}, not published. ` +
        'Pin a published version, or omit definitionVersionId to run the current published version.'
    );
    this.name = 'PlaybookVersionPinNotPublishedError';
  }
}

export interface RunnableVersionResolution {
  definition: typeof playbookDefinitions.$inferSelect;
  version: typeof playbookDefinitionVersions.$inferSelect;
  /** The trimmed reason for an explicit pin; null when the current published version was taken. */
  versionPinReason: string | null;
}

/**
 * TBI-031 — which version a new run gets.
 *
 * Both paths start from the same project-scoped definition lookup, so neither can cross a project
 * boundary: an explicit pin is matched within the definition that lookup returned rather than by
 * version id alone. The pinned lookup deliberately does not filter on status, because a caller who
 * pins a deprecated version should be told it is deprecated rather than told it does not exist.
 */
export async function resolveRunnableVersion(input: {
  project: string;
  definitionId: string;
  explicitVersionId?: string;
  pinReason?: string;
}): Promise<RunnableVersionResolution> {
  /*
   * Scoped by project as well as id. The route's `requirePermission('playbooks:run')` already
   * resolved the caller's permissions against the project in the body, so resolving the definition
   * within that same project is what stops a definition id from another project being started by
   * guessing one.
   */
  const definition = await db.query.playbookDefinitions.findFirst({
    where: and(
      eq(playbookDefinitions.id, input.definitionId),
      eq(playbookDefinitions.project, input.project)
    ),
  });

  if (!definition) {
    throw new PlaybookDefinitionNotFoundError(input.project, input.definitionId);
  }

  if (!input.explicitVersionId) {
    const current = await db.query.playbookDefinitionVersions.findFirst({
      where: and(
        eq(playbookDefinitionVersions.definitionId, definition.id),
        eq(playbookDefinitionVersions.status, 'published')
      ),
      orderBy: [desc(playbookDefinitionVersions.versionNumber)],
    });

    // Before the insert, deliberately. See the file comment.
    if (!current) {
      throw new PlaybookNoPublishedVersionError(definition.name);
    }

    return { definition, version: current, versionPinReason: null };
  }

  /*
   * The reason is what makes an old version's use auditable later, so a pin without one is refused
   * before the version is even read. There is nothing to look up on behalf of a request that
   * cannot be recorded.
   */
  const pinReason = input.pinReason?.trim();
  if (!pinReason) {
    throw new PlaybookVersionPinReasonRequiredError(input.explicitVersionId);
  }

  const pinned = await db.query.playbookDefinitionVersions.findFirst({
    where: and(
      eq(playbookDefinitionVersions.id, input.explicitVersionId),
      eq(playbookDefinitionVersions.definitionId, definition.id)
    ),
  });

  if (!pinned) {
    throw new PlaybookVersionPinNotFoundError(
      input.project,
      definition.name,
      input.explicitVersionId
    );
  }

  if (pinned.status !== 'published') {
    throw new PlaybookVersionPinNotPublishedError(
      definition.name,
      pinned.versionNumber,
      pinned.status
    );
  }

  return { definition, version: pinned, versionPinReason: pinReason };
}

/**
 * A run this call created. `running` means the engine has started it; `queued` means it is
 * accepted and waits for capacity, and `drainQueuedRuns` will start it FIFO.
 */
export interface StartRunResult {
  runId: string;
  status: 'running' | 'queued';
  definitionVersionId: string;
}

export interface StartRunInput extends StartRunRequest {
  initiatorUserId: string;
  triggerSubscriptionId?: string;
  triggerReceiptId?: string;
  /** Runs after the run row exists and before the first step, which may look the run up. */
  onRunCreated?: (runId: string) => Promise<void>;
}

export async function startRun(input: StartRunInput): Promise<StartRunResult> {
  const { definition, version, versionPinReason } = await resolveRunnableVersion({
    project: input.project,
    definitionId: input.definitionId,
    explicitVersionId: input.definitionVersionId,
    pinReason: input.versionPinReason,
  });

  const graph = version.graph as PlaybookGraph;
  if (graph.nodes.length === 0) {
    throw new PlaybookEmptyGraphError(definition.name);
  }

  await assertPlaybookSetup({ graph, project: input.project, userId: input.initiatorUserId });

  /*
   * Between the version check and the insert, so a run refused by the cap writes no row — the same
   * reasoning as the no-published-version case above. The graph guards are not repeated here:
   * publication already ran them, and the version is immutable, so the answer cannot have changed.
   */
  await playbookSpendPolicyService.assertAdmission(input.project);

  /*
   * Admission and the insert share one transaction under the project lock. Two starts cannot both
   * read a free slot, and a refused start (queue full) writes nothing.
   */
  const { runId, admission } = await db.transaction(async (tx) => {
    const decided = await admitRunStart(tx, input.project);
    const [row] = await tx
      .insert(playbookRuns)
      .values({
        project: input.project,
        definitionVersionId: version.id,
        // BR-006: the run pins the version it started under, so editing the Playbook afterwards
        // cannot change what this run does.
        versionPinReason,
        initiatorUserId: input.initiatorUserId,
        status: decided,
        queuedAt: decided === 'queued' ? new Date().toISOString() : null,
        runInput: input.runInput ?? null,
        ...(input.triggerSubscriptionId ? { triggerSubscriptionId: input.triggerSubscriptionId } : {}),
        ...(input.triggerReceiptId ? { triggerReceiptId: input.triggerReceiptId } : {}),
      })
      .returning({ id: playbookRuns.id });
    return { runId: row.id, admission: decided };
  });

  await input.onRunCreated?.(runId);

  if (admission === 'queued') {
    // Usually a no-op for this run: capacity is taken, so the drain stops at once. It starts this
    // run in the same call when a slot opened between admission and here.
    const drained = await drainQueuedRuns(input.project);
    const own = drained.find((entry) => entry.runId === runId);

    if (!own) {
      return { runId, status: 'queued', definitionVersionId: version.id };
    }
    if (own.chain.endedAs === 'failed') {
      throw own.chain.error;
    }
    return { runId, status: 'running', definitionVersionId: version.id };
  }

  /*
   * The engine takes over here. It drives forward until a step parks or the graph ends, which is
   * what lets a definition whose steps all complete in-tick finish without anything nudging it.
   */
  const chain = await beginRun({
    runId,
    project: input.project,
    initiatorUserId: input.initiatorUserId,
    definitionVersionId: version.id,
    graph,
  });

  /*
   * The run row stays on failure. Unlike the no-published-version case, this run really did start —
   * it has a pinned version and a step that failed, and the status view should be able to show why.
   * The chain has already marked both the step and the run failed; rethrowing is what turns a
   * first-step failure into a response the caller can act on rather than a 201 for a dead run.
   */
  if (chain.endedAs === 'failed') {
    throw chain.error;
  }

  return { runId, status: 'running', definitionVersionId: version.id };
}

const FAILURE_REASON_MAX = 2_000;

/** What the run page shows for a run that failed. */
export function runFailureReason(error: unknown): string {
  // The engine returns a failure as a plain object with a message, not as an Error.
  const message = typeof error === 'object' && error !== null && 'message' in error ? error.message : error;
  const text = typeof message === 'string' ? message.trim() : '';
  return (text || 'The run failed without a recorded reason.').slice(0, FAILURE_REASON_MAX);
}

export interface DrainedRun {
  runId: string;
  chain: Awaited<ReturnType<typeof beginRun>>;
}

/**
 * Promotes queued runs for one project, oldest first, while capacity allows. Each promotion is its
 * own transaction, so a crash between two promotions leaves the rest queued, not lost.
 *
 * A promoted run whose engine start throws is marked failed rather than left in `running` with no
 * steps. Other queued runs keep going.
 */
export async function drainQueuedRuns(project: string): Promise<DrainedRun[]> {
  const drained: DrainedRun[] = [];

  for (;;) {
    const next = await claimNextQueuedRun(project);
    if (!next) return drained;

    try {
      const chain = await beginRun({
        runId: next.id,
        project,
        initiatorUserId: next.initiatorUserId,
        definitionVersionId: next.definitionVersionId,
        graph: next.graph as PlaybookGraph,
      });
      drained.push({ runId: next.id, chain });
    } catch (error) {
      console.error(`Queued Playbook run ${next.id} could not start.`, error);
      await db
        .update(playbookRuns)
        .set({
          status: 'failed',
          failureReason: runFailureReason(error),
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .where(and(eq(playbookRuns.id, next.id), eq(playbookRuns.status, 'running')));
    }
  }
}

/**
 * Called when a run leaves a capacity slot (completed, failed, or cancelled). Starts the oldest
 * queued run for the project without making the caller wait. The reconciliation sweep stays the
 * backstop if this call is lost.
 */
export function drainQueuedRunsAfterTerminal(project: string): void {
  void (async () => {
    const [queued] = await db
      .select({ id: playbookRuns.id })
      .from(playbookRuns)
      .where(and(eq(playbookRuns.project, project), eq(playbookRuns.status, 'queued')))
      .limit(1);
    if (queued) await drainQueuedRunsSafely(project);
  })().catch((error) => {
    console.error(`Checking queued Playbook runs for ${project} failed.`, error);
  });
}

/** Drains every project that has queued runs. Called from the reconciliation sweep. */
export async function drainAllQueuedRuns(): Promise<void> {
  const rows = await db
    .selectDistinct({ project: playbookRuns.project })
    .from(playbookRuns)
    .where(eq(playbookRuns.status, 'queued'));

  for (const row of rows) {
    await drainQueuedRunsSafely(row.project);
  }
}

/** Fire-and-forget callers. A drain failure is logged; the next sweep retries the project. */
async function drainQueuedRunsSafely(project: string): Promise<void> {
  try {
    await drainQueuedRuns(project);
  } catch (error) {
    console.error(`Draining queued Playbook runs for ${project} failed.`, error);
  }
}

/**
 * Takes the oldest eligible queued run and flips it to `running`, under the project lock. Returns
 * null when there is nothing queued or no room. Queued runs past their TTL are skipped here and
 * marked `expired` by `playbookReconciliationService` so expired writes stay in one service.
 */
async function claimNextQueuedRun(project: string): Promise<ClaimedQueuedRun | null> {
  return db.transaction(async (tx) => {
    await lockProjectAdmission(tx, project);

    const cutoff = new Date(Date.now() - PLAYBOOK_GUARD_LIMITS.queuedRunTtlMs).toISOString();
    const now = new Date().toISOString();

    const limits = await loadProjectRunLimits(tx, project);
    const counts = await loadRunCapacityCounts(tx, project);
    if (!hasFreeRunCapacity(counts, limits)) return null;

    const [next] = await tx
      .select({
        id: playbookRuns.id,
        initiatorUserId: playbookRuns.initiatorUserId,
        definitionVersionId: playbookRuns.definitionVersionId,
        graph: playbookDefinitionVersions.graph,
      })
      .from(playbookRuns)
      .innerJoin(
        playbookDefinitionVersions,
        eq(playbookRuns.definitionVersionId, playbookDefinitionVersions.id)
      )
      .where(
        and(
          eq(playbookRuns.project, project),
          eq(playbookRuns.status, 'queued'),
          gte(playbookRuns.queuedAt, cutoff)
        )
      )
      .orderBy(asc(playbookRuns.queuedAt), asc(playbookRuns.id))
      .limit(1);
    if (!next) return null;

    // startedAt moves to the real start so run durations do not count time spent queued.
    await tx
      .update(playbookRuns)
      .set({ status: 'running', queuedAt: null, startedAt: now, updatedAt: now })
      .where(and(eq(playbookRuns.id, next.id), eq(playbookRuns.status, 'queued')));

    return next;
  });
}

interface ClaimedQueuedRun {
  id: string;
  initiatorUserId: string;
  definitionVersionId: string;
  graph: unknown;
}
