/**
 * Cross-team Playbook Showcase service (Part 4, Item #2).
 *
 * Aggregates sanitized template metadata and 30-day run metrics across projects without exposing
 * private work-item titles, step logs, or other projects' source code.
 */
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { PlaybookGraph } from '../../shared/types/playbook';
import {
  PLAYBOOK_SHOWCASE_MODULES,
  type PlaybookShowcaseItem,
  type PlaybookShowcaseModule,
} from '../../shared/types/playbookShowcase';
import { db } from '../db/drizzle';
import {
  playbookDefinitionVersions,
  playbookRuns,
  playbookSharedTemplates,
} from '../db/schema';
import { sharedTemplateKey } from './playbookSharedTemplateService';

const VALID_MODULES = new Set<string>(PLAYBOOK_SHOWCASE_MODULES);
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function normalizeModuleTags(tags: readonly string[] | null | undefined): PlaybookShowcaseModule[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<PlaybookShowcaseModule>();
  for (const raw of tags) {
    const clean = raw.trim().toLowerCase();
    if (VALID_MODULES.has(clean)) {
      seen.add(clean as PlaybookShowcaseModule);
    }
  }
  return [...seen];
}

export function deriveCapabilityChips(graph: PlaybookGraph): string[] {
  const chips: string[] = [];
  let gateCount = 0;
  let hasAgent = false;
  let hasAdo = false;
  let hasNotify = false;
  let hasBranch = false;

  for (const node of graph.nodes) {
    if (node.stepType === 'approval-gate') gateCount += 1;
    if (
      node.stepType === 'cursor-agent'
      || node.stepType === 'interactive-agent'
      || node.stepType === 'cloud-agent'
    ) hasAgent = true;
    if (node.stepType === 'apex-action') {
      const op = typeof node.config?.operation === 'string' ? node.config.operation : '';
      if (op.includes('ado')) hasAdo = true;
    }
    if (node.stepType === 'notify') hasNotify = true;
    if (node.stepType === 'branch') hasBranch = true;
  }

  if (hasAgent) chips.push('AI Agent');
  if (hasAdo) chips.push('ADO');
  if (gateCount === 1) chips.push('1 Approval Gate');
  else if (gateCount > 1) chips.push(`${gateCount} Approval Gates`);
  if (hasNotify) chips.push('Notify');
  if (hasBranch) chips.push('Branch');

  return chips;
}

export interface RunMetricSample {
  project: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
}

export function summarizeRunMetrics(samples: readonly RunMetricSample[]): {
  projectsUsingCount: number;
  runsLast30Days: number;
  successRate30d: number | null;
  medianDurationSeconds: number | null;
} {
  const projects = new Set<string>();
  let terminalCount = 0;
  let completedCount = 0;
  const durationsSec: number[] = [];

  for (const sample of samples) {
    projects.add(sample.project);
    if (sample.status === 'completed' || sample.status === 'failed' || sample.status === 'expired') {
      terminalCount += 1;
      if (sample.status === 'completed') completedCount += 1;
    }
    if (sample.startedAt && sample.completedAt) {
      const ms = Date.parse(sample.completedAt) - Date.parse(sample.startedAt);
      if (Number.isFinite(ms) && ms >= 0) {
        durationsSec.push(Math.round(ms / 1000));
      }
    }
  }

  durationsSec.sort((a, b) => a - b);
  const mid = Math.floor(durationsSec.length / 2);
  const medianDurationSeconds = durationsSec.length === 0
    ? null
    : durationsSec.length % 2 === 1
      ? durationsSec[mid]
      : Math.round((durationsSec[mid - 1] + durationsSec[mid]) / 2);

  return {
    projectsUsingCount: projects.size,
    runsLast30Days: samples.length,
    successRate30d: terminalCount > 0 ? Math.round((completedCount / terminalCount) * 100) : null,
    medianDurationSeconds,
  };
}

export async function listPlaybookShowcase(input?: {
  module?: string;
  limit?: number;
}): Promise<PlaybookShowcaseItem[]> {
  const filterModule = input?.module && VALID_MODULES.has(input.module)
    ? (input.module as PlaybookShowcaseModule)
    : null;
  const limit = Math.min(Math.max(input?.limit ?? 20, 1), 50);

  const templates = await db
    .select()
    .from(playbookSharedTemplates)
    .where(and(isNull(playbookSharedTemplates.archivedAt), eq(playbookSharedTemplates.showcaseOptIn, true)))
    .orderBy(desc(playbookSharedTemplates.createdAt))
    .limit(limit * 2);

  const filtered = filterModule
    ? templates.filter((row) => normalizeModuleTags(row.moduleTags).includes(filterModule))
    : templates;

  const selected = filtered.slice(0, limit);
  if (selected.length === 0) return [];

  const sourceDefIds = selected
    .map((row) => row.sourceDefinitionId)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  const samplesByDef = new Map<string, RunMetricSample[]>();
  if (sourceDefIds.length > 0) {
    const sinceIso = new Date(Date.now() - THIRTY_DAYS_MS).toISOString();
    const runRows = await db
      .select({
        definitionId: playbookDefinitionVersions.definitionId,
        project: playbookRuns.project,
        status: playbookRuns.status,
        startedAt: playbookRuns.startedAt,
        completedAt: playbookRuns.completedAt,
      })
      .from(playbookRuns)
      .innerJoin(
        playbookDefinitionVersions,
        eq(playbookRuns.definitionVersionId, playbookDefinitionVersions.id),
      )
      .where(
        and(
          inArray(playbookDefinitionVersions.definitionId, sourceDefIds),
          gte(playbookRuns.createdAt, sinceIso),
        ),
      );

    for (const row of runRows) {
      const list = samplesByDef.get(row.definitionId) ?? [];
      list.push({
        project: row.project,
        status: row.status,
        startedAt: row.startedAt,
        completedAt: row.completedAt,
      });
      samplesByDef.set(row.definitionId, list);
    }
  }

  return selected.map((row) => {
    const graph = row.graph as PlaybookGraph;
    const samples = row.sourceDefinitionId ? (samplesByDef.get(row.sourceDefinitionId) ?? []) : [];
    const metrics = summarizeRunMetrics(samples);
    const summary = row.summary.trim();
    const tagline = summary.length > 120 ? `${summary.slice(0, 119)}…` : summary;

    return {
      templateKey: sharedTemplateKey(row.id),
      name: row.name,
      tagline,
      summary,
      moduleTags: normalizeModuleTags(row.moduleTags),
      stepCount: graph.nodes.length,
      capabilityChips: deriveCapabilityChips(graph),
      projectsUsingCount: Math.max(metrics.projectsUsingCount, 1),
      runsLast30Days: metrics.runsLast30Days,
      successRate30d: metrics.successRate30d,
      medianDurationSeconds: metrics.medianDurationSeconds,
    };
  });
}
