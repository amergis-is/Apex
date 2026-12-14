/**
 * Per-Playbook-run AI usage and cost tracker.
 *
 * Aggregates every AI call belonging to one Playbook run — autonomous agent steps, interactive
 * chat turns, Cloud Agent steps, and linked interview threads — into the standard
 * `EntityUsageRollup` shape rendered by `ArtifactUsageStrip`.
 */
import { and, eq, inArray, or } from 'drizzle-orm';
import type { EntityUsageRollup } from '../../shared/types/aiCostAnalytics';
import { db } from '../db/drizzle';
import {
  agentRuns,
  aiUsageEvents,
  interviews,
  playbookRuns,
  playbookStepRuns,
} from '../db/schema';

const COST_SOURCE_RANK: Record<string, number> = {
  estimated: 0,
  computed: 1,
  reconciled: 2,
  actual: 3,
};

function bestCostSource(sources: readonly string[]): EntityUsageRollup['costSource'] {
  let best: EntityUsageRollup['costSource'] = 'estimated';
  for (const source of sources) {
    if ((COST_SOURCE_RANK[source] ?? 0) > (COST_SOURCE_RANK[best] ?? 0)) {
      best = source as EntityUsageRollup['costSource'];
    }
  }
  return best;
}

export interface PlaybookUsageStepRow {
  id: string;
  stepId: string;
  stepType: string;
  status: string;
  agentRunId: string | null;
  outputInline: unknown;
}

export interface PlaybookUsageEventRow {
  id: string;
  runId: string | null;
  threadId: string | null;
  feature: string;
  skillPath: string | null;
  modelId: string;
  effort: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  costUsd: string | null;
  costSource: string;
  durationMs: number | null;
  createdAt: string;
}

export function extractThreadIdFromStepOutput(outputInline: unknown): string | null {
  if (!outputInline || typeof outputInline !== 'object') return null;
  const threadId = (outputInline as { threadId?: unknown }).threadId;
  return typeof threadId === 'string' && threadId.trim().length > 0 ? threadId.trim() : null;
}

export function buildPlaybookRunUsageRollup(input: {
  events: readonly PlaybookUsageEventRow[];
  labelByRunId: ReadonlyMap<string, string>;
  labelByThreadId: ReadonlyMap<string, string>;
  pendingSteps: string[];
}): EntityUsageRollup {
  const unique = new Map<string, PlaybookUsageEventRow>();
  for (const ev of input.events) {
    if (!unique.has(ev.id)) unique.set(ev.id, ev);
  }
  const events = [...unique.values()];
  if (events.length === 0) {
    return {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      costSource: 'estimated',
      durationMs: 0,
      interactions: 0,
      models: [],
      incomplete: false,
      pendingSteps: input.pendingSteps,
      runs: [],
    };
  }

  const inputTokens = events.reduce((sum, row) => sum + (row.inputTokens ?? 0), 0);
  const outputTokens = events.reduce((sum, row) => sum + (row.outputTokens ?? 0), 0);
  const cacheReadTokens = events.reduce((sum, row) => sum + (row.cacheReadTokens ?? 0), 0);
  const costUsd = events.reduce((sum, row) => sum + (parseFloat(row.costUsd ?? '0') || 0), 0);
  const recordedDuration = events.reduce((sum, row) => sum + (row.durationMs ?? 0), 0);
  const createdTimes = events
    .map((row) => Date.parse(row.createdAt))
    .filter((ms) => Number.isFinite(ms));
  const elapsedFallback =
    createdTimes.length >= 2 ? Math.max(0, Math.max(...createdTimes) - Math.min(...createdTimes)) : 0;
  const durationMs = recordedDuration > 0 ? recordedDuration : elapsedFallback;
  const models = [...new Set(events.map((row) => row.modelId).filter(Boolean))];
  const onlyEstimatedCost = events.every((row) => row.costSource === 'estimated');
  const ordered = [...events].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    totalTokens: inputTokens + outputTokens + cacheReadTokens,
    costUsd,
    costSource: bestCostSource(events.map((row) => row.costSource)),
    durationMs,
    interactions: events.length,
    models,
    incomplete: costUsd === 0 && onlyEstimatedCost && inputTokens + outputTokens + cacheReadTokens > 0,
    pendingSteps: input.pendingSteps,
    runs: ordered.map((row) => {
      const label =
        (row.runId ? input.labelByRunId.get(row.runId) : undefined)
        ?? (row.threadId ? input.labelByThreadId.get(row.threadId) : undefined)
        ?? row.feature;
      return {
        label,
        modelId: row.modelId,
        effort: (row.effort ?? null) as EntityUsageRollup['runs'][number]['effort'],
        inputTokens: row.inputTokens ?? 0,
        outputTokens: row.outputTokens ?? 0,
        cacheReadTokens: row.cacheReadTokens ?? 0,
        durationMs: row.durationMs ?? null,
        costUsd: parseFloat(row.costUsd ?? '0') || 0,
        createdAt: row.createdAt,
      };
    }),
  };
}

export async function getPlaybookRunUsageRollup(
  project: string,
  runId: string,
): Promise<EntityUsageRollup | null> {
  const [run] = await db
    .select({ id: playbookRuns.id })
    .from(playbookRuns)
    .where(and(eq(playbookRuns.id, runId), eq(playbookRuns.project, project)))
    .limit(1);
  if (!run) return null;

  const steps: PlaybookUsageStepRow[] = await db
    .select({
      id: playbookStepRuns.id,
      stepId: playbookStepRuns.stepId,
      stepType: playbookStepRuns.stepType,
      status: playbookStepRuns.status,
      agentRunId: playbookStepRuns.agentRunId,
      outputInline: playbookStepRuns.outputInline,
    })
    .from(playbookStepRuns)
    .where(eq(playbookStepRuns.runId, runId));

  const labelByRunId = new Map<string, string>();
  const labelByThreadId = new Map<string, string>();
  const agentRunIds = new Set<string>();
  const threadIds = new Set<string>();
  const pendingSteps: string[] = [];

  for (const step of steps) {
    const label = step.stepId;
    if (step.agentRunId) {
      agentRunIds.add(step.agentRunId);
      labelByRunId.set(step.agentRunId, label);
    }
    const outputThreadId = extractThreadIdFromStepOutput(step.outputInline);
    if (outputThreadId) {
      threadIds.add(outputThreadId);
      labelByThreadId.set(outputThreadId, label);
    }
    if (
      (step.status === 'running' || step.status === 'suspended')
      && (step.stepType === 'cursor-agent'
        || step.stepType === 'interactive-agent'
        || step.stepType === 'cloud-agent'
        || step.stepType === 'interview'
        || step.stepType === 'build')
    ) {
      pendingSteps.push(label);
    }
  }

  if (agentRunIds.size > 0) {
    const runRows = await db
      .select({ id: agentRuns.id, threadId: agentRuns.threadId })
      .from(agentRuns)
      .where(inArray(agentRuns.id, [...agentRunIds]));
    for (const row of runRows) {
      if (row.threadId) {
        threadIds.add(row.threadId);
        const label = labelByRunId.get(row.id);
        if (label && !labelByThreadId.has(row.threadId)) {
          labelByThreadId.set(row.threadId, label);
        }
      }
    }
  }

  const linkedInterviews = await db
    .select({ chatThreadId: interviews.chatThreadId })
    .from(interviews)
    .where(eq(interviews.playbookRunId, runId));
  for (const row of linkedInterviews) {
    if (row.chatThreadId) {
      threadIds.add(row.chatThreadId);
      if (!labelByThreadId.has(row.chatThreadId)) {
        labelByThreadId.set(row.chatThreadId, 'Interview');
      }
    }
  }

  const clauses = [
    and(eq(aiUsageEvents.entityType, 'playbook-run'), eq(aiUsageEvents.entityId, runId)),
  ];
  if (agentRunIds.size > 0) {
    clauses.push(inArray(aiUsageEvents.runId, [...agentRunIds]));
  }
  if (threadIds.size > 0) {
    clauses.push(inArray(aiUsageEvents.threadId, [...threadIds]));
  }

  const events = await db
    .select({
      id: aiUsageEvents.id,
      runId: aiUsageEvents.runId,
      threadId: aiUsageEvents.threadId,
      feature: aiUsageEvents.feature,
      skillPath: aiUsageEvents.skillPath,
      modelId: aiUsageEvents.modelId,
      effort: aiUsageEvents.effort,
      inputTokens: aiUsageEvents.inputTokens,
      outputTokens: aiUsageEvents.outputTokens,
      cacheReadTokens: aiUsageEvents.cacheReadTokens,
      costUsd: aiUsageEvents.costUsd,
      costSource: aiUsageEvents.costSource,
      durationMs: aiUsageEvents.durationMs,
      createdAt: aiUsageEvents.createdAt,
    })
    .from(aiUsageEvents)
    .where(clauses.length === 1 ? clauses[0] : or(...clauses));

  return buildPlaybookRunUsageRollup({
    events,
    labelByRunId,
    labelByThreadId,
    pendingSteps,
  });
}
