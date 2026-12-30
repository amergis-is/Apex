/**
 * The notes and pinned commits that the agent steps of one Playbook run share, and the measurement
 * of each agent step.
 *
 * A row in `playbook_run_contexts` means that the run started with the `playbook-run-context` flag
 * on, so turning the flag off later does not change a run in progress. Every query is keyed by run
 * id: notes never reach another run.
 */
import { and, asc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  PLAYBOOK_RUN_CONTEXT_FLAG,
  PLAYBOOK_RUN_CONTEXT_SECTIONS,
  type PlaybookRepositoryPinRecord,
  type PlaybookRunContextEntry,
  type PlaybookRunMeasurements,
} from '../../shared/types/playbookRunContext';
import type { CursorAgentStepConfig, PlaybookGraph } from '../../shared/types/playbook';
import { runContextBlockJson } from '../../shared/utils/playbookRunContextBlock';
import { db } from '../db/drizzle';
import {
  agentRunEvents,
  agentRuns,
  playbookDefinitionVersions,
  playbookRunContexts,
  playbookRuns,
  playbookStepMetrics,
  playbookStepRuns,
} from '../db/schema';
import { isFeatureEnabled } from './featureFlagService';
import { iterationIndex } from './playbookLoopCursor';
import {
  emptyReport,
  filesReadFrom,
  limitFiles,
  parseRunContextReport,
  renderRunContext,
  RUN_CONTEXT_REPORT_INSTRUCTION,
} from './playbookRunContextNotes';
import { getSkillConfig, listSkillConfigsForProject } from './projectSettingsService';
import { runContextStepTypes } from './playbookSteps/registry';
import {
  PlaybookRepositoryPinError,
  resolvePlaybookRepositoryPin,
  type PlaybookRepository,
} from './playbookSteps/repositoryPin';
import { PlaybookStepBlockedError } from './playbookSteps/stepBlocked';

/** What an agent step adapter adds to its agent. */
export interface AttachedRunContext {
  /** Goes after the step prompt. Never part of the text a person sees in the chat. */
  promptSection: string;
  /** The commit this step reads. Missing when the project has no repository or the step names its own. */
  pin?: { repository: PlaybookRepository; sha: string };
}

type RunContextRow = typeof playbookRunContexts.$inferSelect;

function nowIso(): string {
  return new Date().toISOString();
}

function pinKey(repository: Pick<PlaybookRepository, 'provider' | 'repo'>): string {
  return `${repository.provider}:${repository.repo}`;
}

/** One entry for each repository. The default setting is first, so its branch is the one used. */
async function projectRepositories(project: string): Promise<PlaybookRepository[]> {
  const byKey = new Map<string, PlaybookRepository>();
  for (const config of await listSkillConfigsForProject(project)) {
    const repo = config.skillRepo?.trim();
    if (!repo) continue;
    const repository: PlaybookRepository = {
      provider: config.skillProvider ?? 'ado', project, repo, branch: config.skillBranch ?? 'main',
    };
    if (!byKey.has(pinKey(repository))) byKey.set(pinKey(repository), repository);
  }
  return [...byKey.values()];
}

async function readPin(repository: PlaybookRepository): Promise<PlaybookRepositoryPinRecord> {
  const { provider, repo, branch } = repository;
  const pin = await resolvePlaybookRepositoryPin(repository, undefined);
  return {
    provider, repo, branch, sha: pin.groundedSha,
    ...(pin.promptNote?.startsWith('## Repository branch') ? { note: pin.promptNote } : {}),
  };
}

async function loadContext(runId: string): Promise<RunContextRow | undefined> {
  return db.query.playbookRunContexts.findFirst({ where: eq(playbookRunContexts.runId, runId) });
}

/** Creates the store of a new run and pins its repositories. A failure never stops the run. */
export async function startRunContext(input: {
  runId: string;
  project: string;
  initiatorUserId: string;
}): Promise<void> {
  const enabled = await isFeatureEnabled(PLAYBOOK_RUN_CONTEXT_FLAG, {
    userId: input.initiatorUserId, project: input.project,
  }).catch(() => false);

  // @feature-flag:playbook-run-context start winner=enabled
  if (enabled) {
    // @feature-flag:playbook-run-context enabled-start
    await createRunContext(input.runId, input.project).catch((error: unknown) => {
      console.error(`[playbook] run ${input.runId} starts without shared notes:`, error);
    });
    // @feature-flag:playbook-run-context enabled-end
  } else {
    // @feature-flag:playbook-run-context disabled-start
    // Without a row, every step runs as it did before the run context existed.
    // @feature-flag:playbook-run-context disabled-end
  }
  // @feature-flag:playbook-run-context end
}

async function createRunContext(runId: string, project: string): Promise<void> {
  const pins = await Promise.all((await projectRepositories(project)).map(async (repository) => {
    const { provider, repo, branch } = repository;
    // A repository that cannot be read now is tried again by the first step that needs it.
    const pin = await readPin(repository).catch(() => ({ provider, repo, branch }));
    return [pinKey(repository), pin] as const;
  }));
  await db.insert(playbookRunContexts)
    .values({ runId, repositoryPins: Object.fromEntries(pins) })
    .onConflictDoNothing();
}

/** The commit of one repository for this run. Two steps that need it at once get the same one. */
async function ensurePin(
  context: RunContextRow,
  repository: PlaybookRepository,
): Promise<PlaybookRepositoryPinRecord> {
  const key = pinKey(repository);
  const saved = context.repositoryPins[key];
  if (saved?.sha) return saved;
  let pin: PlaybookRepositoryPinRecord;
  try {
    pin = await readPin(repository);
  } catch (error) {
    if (error instanceof PlaybookRepositoryPinError) throw new PlaybookStepBlockedError(error.message);
    throw error;
  }
  return db.transaction(async (tx) => {
    const [row] = await tx.select({ pins: playbookRunContexts.repositoryPins })
      .from(playbookRunContexts)
      .where(eq(playbookRunContexts.runId, context.runId))
      .for('update');
    const first = row?.pins[key];
    if (first?.sha) return first;
    await tx.update(playbookRunContexts)
      .set({ repositoryPins: { ...row?.pins, [key]: pin }, updatedAt: nowIso() })
      .where(eq(playbookRunContexts.runId, context.runId));
    return pin;
  });
}

/**
 * Builds the notes for one agent step. Returns undefined for a step type that takes no notes, a step
 * with no Brief or Fresh value, and a run that started with the flag off.
 *
 * The caller has checked the initiator's permission in the project.
 */
export async function attachRunContext(input: {
  runId: string;
  stepRunId: string;
  stepType: string;
  project: string;
  config: Record<string, unknown>;
}): Promise<AttachedRunContext | undefined> {
  if (!runContextStepTypes().includes(input.stepType)) return undefined;
  const config = input.config as unknown as CursorAgentStepConfig;
  const mode = config.runContext;
  if (!mode || !(await loadContext(input.runId))) return undefined;

  // The step before this one may have finished a moment ago.
  await collectRunContext(input.runId);
  const context = await loadContext(input.runId);
  if (!context) return undefined;

  const repositories = await projectRepositories(input.project);
  const skillConfig = await getSkillConfig(input.project);
  const own = skillConfig?.skillRepo?.trim()
    ? repositories.find((item) => item.repo === skillConfig.skillRepo?.trim() && item.provider === (skillConfig.skillProvider ?? 'ado'))
    : undefined;
  const pin = own && !config.repositoryRef?.trim() ? await ensurePin(context, own) : undefined;

  // A repository that left the project since the run started is not shown.
  const current = new Set(repositories.map(pinKey));
  const pins = Object.entries(context.repositoryPins)
    .filter(([key]) => current.has(key))
    .map(([key, saved]) => (own && pin && key === pinKey(own) ? pin : saved));
  if (own && pin && !context.repositoryPins[pinKey(own)]) pins.push(pin);
  const entries = Object.values(context.entries)
    .map((entry) => (entry.repositoryKey && !current.has(entry.repositoryKey) ? { ...entry, files: [] } : entry))
    .sort((left, right) => right.completedAt.localeCompare(left.completedAt));

  const notes = renderRunContext({
    pins,
    entries,
    sections: mode === 'brief' ? PLAYBOOK_RUN_CONTEXT_SECTIONS : config.runContextInputs ?? [],
  });
  const measured = { contextMode: mode, contextChars: notes.text.length, contextOmitted: notes.omitted };
  await db.insert(playbookStepMetrics)
    .values({ stepRunId: input.stepRunId, runId: input.runId, ...measured })
    .onConflictDoUpdate({ target: playbookStepMetrics.stepRunId, set: measured });

  return {
    promptSection: [notes.text, pin?.note, RUN_CONTEXT_REPORT_INSTRUCTION].filter(Boolean).join('\n\n'),
    ...(own && pin?.sha ? { pin: { repository: own, sha: pin.sha } } : {}),
  };
}

/** The newest reply that carries a report, or the newest reply when none does. */
async function reportingReply(runIds: readonly string[], threadId: string | null): Promise<string | null> {
  const [{ readInteractiveRunReply, readV2ScorecardFiles }, { getThread }] = await Promise.all([
    import('./playbookSteps/v2StepArtifacts'),
    import('./chatAgentService'),
  ]);
  let newest: string | null = null;
  for (const runId of runIds) {
    const interactive = await readInteractiveRunReply(runId);
    const reply = interactive ? interactive.text : (await readV2ScorecardFiles(runId))?.reply ?? null;
    if (reply && runContextBlockJson(reply) !== null) return reply;
    newest ??= reply;
  }
  const messages = threadId ? (await getThread(threadId))?.messages ?? [] : [];
  for (const message of [...messages].reverse()) {
    if (message.role !== 'agent' || message.toolName || !message.text.trim()) continue;
    if (runContextBlockJson(message.text) !== null) return message.text;
    newest ??= message.text;
  }
  return newest;
}

interface FinishedStep {
  stepRunId: string;
  stepId: string;
  agentRunId: string | null;
  resumeToken: string | null;
  inputInline: Record<string, unknown> | null;
  outputInline: Record<string, unknown> | null;
  startedAt: string | null;
  completedAt: string | null;
}

/** The agent runs of one step. A chat has one for each turn. */
async function agentRunsOf(step: FinishedStep, threadId: string | null) {
  const scope = [
    ...(step.agentRunId ? [eq(agentRuns.id, step.agentRunId)] : []),
    // A thread can serve several runs, so older turns on it are not part of this step.
    ...(threadId && step.startedAt
      ? [and(eq(agentRuns.threadId, threadId), gte(agentRuns.createdAt, step.startedAt))]
      : []),
  ];
  if (scope.length === 0) return [];
  return db.select({ id: agentRuns.id, startedAt: agentRuns.startedAt, updatedAt: agentRuns.updatedAt })
    .from(agentRuns)
    .where(or(...scope))
    .orderBy(asc(agentRuns.createdAt));
}

async function collectStep(
  runId: string,
  step: FinishedStep,
  shared: { context: RunContextRow | undefined; graph: PlaybookGraph; repositoryKey?: string },
): Promise<void> {
  const savedThread = step.outputInline?.threadId;
  const threadId = (typeof savedThread === 'string' && savedThread) || step.resumeToken || null;
  const runs = await agentRunsOf(step, threadId);
  const runIds = runs.map((run) => run.id);
  const events = runIds.length > 0
    ? await db.select({ event: agentRunEvents.event })
      .from(agentRunEvents)
      .where(and(
        inArray(agentRunEvents.runId, runIds),
        sql`${agentRunEvents.event} ->> 'type' IN ('tool_call', 'tool_status')`,
      ))
      .orderBy(asc(agentRunEvents.ordinal))
    : [];
  const read = filesReadFrom(events.map((row) => row.event));
  const agentMs = runs.reduce(
    (sum, run) => sum + Math.max(0, Date.parse(run.updatedAt) - Date.parse(run.startedAt)), 0,
  );

  if (shared.context) {
    const files = limitFiles(read);
    const nodeId = iterationIndex(step.stepId).baseId;
    const title = shared.graph.nodes.find((node) => node.id === nodeId)?.title?.trim() || step.stepId;
    let entry: PlaybookRunContextEntry = {
      ...emptyReport(),
      title,
      completedAt: new Date(step.completedAt ?? Date.now()).toISOString(),
      files: files.files,
      ...(shared.repositoryKey ? { repositoryKey: shared.repositoryKey } : {}),
      report: 'not-requested',
      omitted: files.omitted,
    };
    if (step.inputInline?.runContext) {
      try {
        const { status, report, omitted } = parseRunContextReport(
          await reportingReply([...runIds].reverse(), threadId),
        );
        entry = { ...entry, ...report, report: status, omitted: [...omitted, ...files.omitted] };
      } catch (error) {
        console.warn(`[playbook] could not read the notes of step ${step.stepId} on run ${runId}:`, error);
        entry = { ...entry, report: 'unreadable' };
      }
    }
    await db.update(playbookRunContexts)
      .set({
        entries: sql`${playbookRunContexts.entries} || ${JSON.stringify({ [step.stepId]: entry })}::jsonb`,
        updatedAt: nowIso(),
      })
      .where(eq(playbookRunContexts.runId, runId));
  }

  const earlier = await db.select({ files: playbookStepMetrics.filesRead })
    .from(playbookStepMetrics)
    .where(and(eq(playbookStepMetrics.runId, runId), sql`${playbookStepMetrics.collectedAt} IS NOT NULL`));
  const known = new Set(earlier.flatMap((row) => row.files));
  const measured = {
    filesRead: read,
    filesReadBefore: read.filter((file) => known.has(file)).length,
    agentMs: Math.round(agentMs),
    collectedAt: nowIso(),
  };
  await db.insert(playbookStepMetrics)
    .values({ stepRunId: step.stepRunId, runId, ...measured })
    .onConflictDoUpdate({
      target: playbookStepMetrics.stepRunId,
      set: measured,
      setWhere: isNull(playbookStepMetrics.collectedAt),
    });
}

/**
 * Reads what each finished agent step did, once per step. Measurement runs for every run. Notes are
 * stored only for a run that has a context. Safe to call again and from two processes at once.
 */
export async function collectRunContext(runId: string): Promise<void> {
  const steps = await db.select({
    stepRunId: playbookStepRuns.id,
    stepId: playbookStepRuns.stepId,
    agentRunId: playbookStepRuns.agentRunId,
    resumeToken: playbookStepRuns.resumeToken,
    inputInline: playbookStepRuns.inputInline,
    outputInline: playbookStepRuns.outputInline,
    startedAt: playbookStepRuns.startedAt,
    completedAt: playbookStepRuns.completedAt,
  })
    .from(playbookStepRuns)
    .leftJoin(playbookStepMetrics, eq(playbookStepMetrics.stepRunId, playbookStepRuns.id))
    .where(and(
      eq(playbookStepRuns.runId, runId),
      eq(playbookStepRuns.status, 'completed'),
      inArray(playbookStepRuns.stepType, runContextStepTypes()),
      isNull(playbookStepMetrics.collectedAt),
    ))
    .orderBy(asc(playbookStepRuns.completedAt));
  if (steps.length === 0) return;

  const [run] = await db.select({ project: playbookRuns.project, graph: playbookDefinitionVersions.graph })
    .from(playbookRuns)
    .innerJoin(playbookDefinitionVersions, eq(playbookRuns.definitionVersionId, playbookDefinitionVersions.id))
    .where(eq(playbookRuns.id, runId))
    .limit(1);
  if (!run) return;
  const context = await loadContext(runId);
  const config = context ? await getSkillConfig(run.project) : null;
  const repo = config?.skillRepo?.trim();
  for (const step of steps) {
    await collectStep(runId, step, {
      context,
      graph: run.graph as PlaybookGraph,
      ...(repo ? { repositoryKey: pinKey({ provider: config?.skillProvider ?? 'ado', repo }) } : {}),
    });
  }
}

/** Cost, time, and file reads of each agent step, so runs with the flag on and off can be compared. */
export async function getPlaybookRunMeasurements(
  project: string,
  runId: string,
): Promise<PlaybookRunMeasurements | null> {
  const { getPlaybookRunUsageRollup } = await import('./playbookRunUsageService');
  const usage = await getPlaybookRunUsageRollup(project, runId);
  if (!usage) return null;
  await collectRunContext(runId);
  const [context, rows] = await Promise.all([
    loadContext(runId),
    db.select({ metrics: playbookStepMetrics, stepId: playbookStepRuns.stepId })
      .from(playbookStepMetrics)
      .innerJoin(playbookStepRuns, eq(playbookStepRuns.id, playbookStepMetrics.stepRunId))
      .where(eq(playbookStepMetrics.runId, runId))
      .orderBy(asc(playbookStepRuns.createdAt)),
  ]);
  return {
    runContextEnabled: Boolean(context),
    repositories: Object.values(context?.repositoryPins ?? {}),
    steps: rows.map(({ metrics, stepId }) => {
      const costs = usage.runs.filter((run) => run.label === stepId);
      const statuses = costs.map((run) => run.costStatus ?? 'estimated');
      return {
        stepRunId: metrics.stepRunId,
        stepId,
        contextMode: metrics.contextMode,
        contextChars: metrics.contextChars,
        contextOmitted: metrics.contextOmitted,
        filesRead: metrics.filesRead.length,
        filesReadBefore: metrics.filesReadBefore,
        agentMs: metrics.agentMs,
        costUsd: costs.reduce((sum, run) => sum + (run.costStatus === 'unknown' ? 0 : run.costUsd), 0),
        costStatus: statuses.length === 0 || statuses.includes('unknown')
          ? 'unknown'
          : statuses.includes('estimated') ? 'estimated' : 'known',
      };
    }),
  };
}
