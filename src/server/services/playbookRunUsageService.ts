/**
 * Per-Playbook-run AI usage and cost tracker.
 *
 * Aggregates every AI call belonging to one Playbook run — autonomous agent steps, interactive
 * chat turns, Cloud Agent steps, and linked interview threads — into the standard
 * `EntityUsageRollup` shape rendered by `ArtifactUsageStrip`.
 */
import { and, eq, inArray, or } from 'drizzle-orm';
import type { AiCostSource, AiCostStatus, AiTokenSource, EntityUsageRollup } from '../../shared/types/aiCostAnalytics';
import { db } from '../db/drizzle';
import {
  agentRuns,
  aiUsageEvents,
  interviews,
  playbookRuns,
  playbookStepRuns,
} from '../db/schema';
import { isAgentStepType } from './playbookSteps/registry';

/** Weakest first. One guessed cost makes the total a guess, so a total takes the weakest label. */
const COST_SOURCES: readonly AiCostSource[] = ['estimated', 'allocated', 'computed'];
const COST_STATUSES: readonly AiCostStatus[] = ['unknown', 'estimated', 'known'];

function weakest<T>(order: readonly T[], values: readonly T[]): T {
  return order.find((value) => values.includes(value)) ?? order[0];
}

function costStatusOf(row: Pick<PlaybookUsageEventRow, 'costSource' | 'tokenSource'>): AiCostStatus {
  // The runtime can report a cost and no tokens.
  if (row.costSource === 'computed') return 'known';
  return row.tokenSource === 'exact' ? 'estimated' : 'unknown';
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
  cacheWriteTokens: number | null;
  costSource: AiCostSource;
  tokenSource: AiTokenSource;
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
  const cacheWriteTokens = events.reduce((sum, row) => sum + (row.cacheWriteTokens ?? 0), 0);
  const knownEvents = events.filter((row) => costStatusOf(row) !== 'unknown');
  const costUsd = knownEvents.reduce((sum, row) => sum + (parseFloat(row.costUsd ?? '0') || 0), 0);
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
    totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    costUsd,
    costSource: weakest(COST_SOURCES, events.map((row) => row.costSource)),
    costStatus: weakest(COST_STATUSES, events.map(costStatusOf)),
    durationMs,
    interactions: events.length,
    models,
    incomplete: costUsd === 0 && knownEvents.length === events.length && onlyEstimatedCost && inputTokens + outputTokens + cacheReadTokens > 0,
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
        cacheWriteTokens: row.cacheWriteTokens ?? 0,
        costStatus: costStatusOf(row),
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
      && (isAgentStepType(step.stepType)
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
      cacheWriteTokens: aiUsageEvents.cacheWriteTokens,
      tokenSource: aiUsageEvents.tokenSource,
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
