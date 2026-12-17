/**
 * The dashboard's live canvas (Wave 3, item #11). It draws the published version as a read-only
 * flow with live counts on each step. A click selects a step and opens its summary. The summary
 * links to the step's active runs in the Run Console, and can filter the run list to that step.
 *
 * Before the first publish, it draws the draft with no counts.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type {
  PlaybookGraph,
  PlaybookLayoutPositions,
} from '../../shared/types/playbook';
import type { PlaybookStepTelemetry } from '../../shared/types/playbookTelemetry';
import {
  usePlaybookStepPalette,
  usePlaybookVersionGraph,
  usePlaybookVersionLayout,
} from '../hooks/usePlaybookCanvas';
import type { PlaybookNodeBadge } from '../utils/playbookCanvasGraph';
import {
  layoutPlaybookGraph,
  positionsOverlap,
} from '../utils/playbookCanvasLayout';
import {
  telemetryBadges,
  failurePercent,
} from '../utils/playbookStepTelemetry';
import { PlaybookCanvas } from './PlaybookCanvas';
import { formatDuration } from './playbookRunStats';
import { stepMeta } from './playbookStepCatalog';
import styles from './PlaybookInteractiveOverviewCanvas.module.css';

const MAX_RUN_LINKS = 3;

interface PlaybookInteractiveOverviewCanvasProps {
  project: string;
  definitionId: string;
  /** The version to draw. Null before the first publish, when the draft is drawn instead. */
  publishedVersionId: string | null;
  draftGraph: PlaybookGraph;
  telemetry: PlaybookStepTelemetry | undefined;
  /** The run list is filtered to runs at this step. Null shows every run. */
  runFilterStepId: string | null;
  onRunFilterChange: (stepId: string | null) => void;
}

export const PlaybookInteractiveOverviewCanvas: React.FC<
  PlaybookInteractiveOverviewCanvasProps
> = ({
  project,
  definitionId,
  publishedVersionId,
  draftGraph,
  telemetry,
  runFilterStepId,
  onRunFilterChange,
}) => {
  const versionGraph = usePlaybookVersionGraph(
    project,
    definitionId,
    publishedVersionId,
    true
  );
  const layoutQuery = usePlaybookVersionLayout(
    project,
    definitionId,
    publishedVersionId,
    true
  );
  const palette = usePlaybookStepPalette(project, true);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  // A tidied layout is tagged with the saved positions it came from. A stale one is ignored
  // instead of being reset inside the effect.
  const [tidied, setTidied] = useState<{
    source: PlaybookLayoutPositions;
    positions: PlaybookLayoutPositions;
  } | null>(null);

  const graph: PlaybookGraph | undefined = publishedVersionId
    ? versionGraph.data?.graph
    : draftGraph;
  const savedPositions = layoutQuery.data?.positions;

  useEffect(() => {
    if (!graph || !savedPositions || !positionsOverlap(savedPositions))
      return undefined;
    let cancelled = false;
    void layoutPlaybookGraph(graph).then((next) => {
      if (!cancelled) setTidied({ source: savedPositions, positions: next });
    });
    return () => {
      cancelled = true;
    };
  }, [graph, savedPositions]);

  // The server default window. The label reads right before the first telemetry response lands.
  const days = telemetry?.days ?? 14;
  const badges = useMemo(() => {
    const byStep: Record<string, PlaybookNodeBadge[]> = {};
    for (const node of graph?.nodes ?? []) {
      const chips = telemetryBadges(telemetry?.nodes[node.id], days);
      if (chips.length > 0) byStep[node.id] = chips;
    }
    return byStep;
  }, [graph, telemetry, days]);

  const stepLabels = useMemo(
    () =>
      Object.fromEntries(
        (palette.data?.items ?? []).map((item) => [item.stepType, item.label])
      ),
    [palette.data]
  );

  if (publishedVersionId && versionGraph.isPending) {
    return <p className={styles.muted}>Loading steps…</p>;
  }
  if (publishedVersionId && versionGraph.isError) {
    return (
      <p className={styles.muted} role="alert">
        Could not load the steps.
      </p>
    );
  }
  if (!graph || graph.nodes.length === 0) {
    return (
      <p className={styles.muted}>
        No steps yet. Open the builder to add the first one.
      </p>
    );
  }

  const positions =
    (tidied && tidied.source === savedPositions
      ? tidied.positions
      : savedPositions) ?? {};
  const selectedNode = selectedStepId
    ? graph.nodes.find((node) => node.id === selectedStepId)
    : undefined;
  const stats = selectedNode ? telemetry?.nodes[selectedNode.id] : undefined;
  const finished = stats?.finishedCount ?? 0;
  const failed = stats?.failedCount ?? 0;
  const percent = stats ? failurePercent(stats) : null;
  const median = stats?.medianDurationMs ?? null;
  const filtered =
    selectedNode !== undefined && runFilterStepId === selectedNode.id;
  const activeRunIds = stats?.activeRunIds ?? [];

  return (
    <div className={styles.wrap} {...{ 'data-testid': 'playbook-live-canvas' }}>
      <div className={styles.frame}>
        <PlaybookCanvas
          graph={graph}
          positions={positions}
          stepLabels={stepLabels}
          readOnly
          nodeBadges={badges}
          selectedNodeId={selectedStepId}
          onSelectNode={setSelectedStepId}
        />
      </div>

      {selectedNode ? (
        <section
          className={styles.summary}
          aria-label="Selected step"
          {...{ 'data-testid': 'playbook-live-canvas-summary' }}
        >
          <header className={styles.summaryHead}>
            <span className={styles.summaryTitle}>
              {selectedNode.title?.trim() ||
                stepMeta(selectedNode.stepType).title}
            </span>
            <span className={styles.summaryType}>
              {stepMeta(selectedNode.stepType).title}
            </span>
          </header>
          <dl className={styles.facts}>
            <div>
              <dt>Now</dt>
              <dd>
                {stats?.runningCount ?? 0} running · {stats?.waitingCount ?? 0}{' '}
                in progress
              </dd>
            </div>
            <div>
              <dt>Last {days} days</dt>
              <dd>
                {finished - failed} passed · {failed} failed
                {percent !== null && failed > 0 ? ` (${percent}%)` : ''}
              </dd>
            </div>
            <div>
              <dt>Median duration</dt>
              <dd>{median === null ? '—' : formatDuration(median)}</dd>
            </div>
          </dl>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.button}
              aria-pressed={filtered}
              onClick={() =>
                onRunFilterChange(filtered ? null : selectedNode.id)
              }
              {...{ 'data-testid': 'playbook-live-canvas-filter' }}
            >
              {filtered ? 'Show all runs' : 'Show runs at this step'}
            </button>
            {activeRunIds.slice(0, MAX_RUN_LINKS).map((runId, index) => (
              <Link
                key={runId}
                to={`/playbooks/runs/${runId}`}
                className={styles.link}
                {...{ 'data-testid': 'playbook-live-canvas-run-link' }}
              >
                Open active run{activeRunIds.length > 1 ? ` ${index + 1}` : ''}{' '}
                in Console
              </Link>
            ))}
            {activeRunIds.length === 0 ? (
              <span className={styles.muted}>No active run at this step.</span>
            ) : null}
          </div>
        </section>
      ) : (
        <p className={styles.hint}>
          Select a step to see its live counts and recent runs.
        </p>
      )}
    </div>
  );
};

export default PlaybookInteractiveOverviewCanvas;
