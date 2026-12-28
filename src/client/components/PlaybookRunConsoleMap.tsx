/**
 * The Map view of a run: the version graph with live step states, under one line that says which
 * step needs attention. The page mounts this the first time the user opens the map.
 */
import React, { useEffect, useMemo, useState } from 'react';
import type {
  PlaybookGraph,
  PlaybookLayoutPositions,
  PlaybookRunDetail,
  PlaybookStepRun,
  PlaybookStepRunStatus,
} from '../../shared/types/playbook';
import { usePlaybookStepPalette, usePlaybookVersionLayout } from '../hooks/usePlaybookCanvas';
import { layoutPlaybookGraph, positionsOverlap } from '../utils/playbookCanvasLayout';
import { PlaybookCanvas } from './PlaybookCanvas';
import { duration } from './PlaybookStepDetailDrawer';
import { stepMeta } from './playbookStepCatalog';
import { stepStatusLabel } from './playbookStatusFormat';
import { attentionStep, latestStepForNode, personWaitLabel, stepNodeId } from './playbookRunConsoleModel';
import styles from './PlaybookRunConsoleMap.module.css';

const NO_POSITIONS: PlaybookLayoutPositions = {};

interface PlaybookRunConsoleMapProps {
  project: string;
  run: PlaybookRunDetail;
  graph: PlaybookGraph | null;
  graphFailed: boolean;
  /** False while the Workspace view is on top. The map stays mounted, so it keeps its pan and zoom. */
  active: boolean;
  focus: PlaybookStepRun | null;
  now: number;
  onOpenStep: (stepRunId: string) => void;
  onBackToWorkspace: () => void;
}

export const PlaybookRunConsoleMap: React.FC<PlaybookRunConsoleMapProps> = ({
  project,
  run,
  graph,
  graphFailed,
  active,
  focus,
  now,
  onOpenStep,
  onBackToWorkspace,
}) => {
  // Tagged with the saved positions it came from, so a stale layout is ignored, not reset.
  const [tidied, setTidied] = useState<{
    source: PlaybookLayoutPositions;
    positions: PlaybookLayoutPositions;
  } | null>(null);
  const [canvasMounted, setCanvasMounted] = useState(false);
  const [notRunNodeId, setNotRunNodeId] = useState<string | null>(null);
  const layoutQuery = usePlaybookVersionLayout(project, run.definitionId, run.definitionVersionId, true);
  const palette = usePlaybookStepPalette(project, true);

  const savedPositions = layoutQuery.data?.positions;
  const needsTidy = useMemo(
    () => Boolean(savedPositions && positionsOverlap(savedPositions)),
    [savedPositions],
  );
  const tidiedPositions = tidied && tidied.source === savedPositions ? tidied.positions : null;
  const steps = run.steps;
  const stepLabels = useMemo(
    () => Object.fromEntries((palette.data?.items ?? []).map((item) => [item.stepType, item.label])),
    [palette.data],
  );
  const statusByNodeId = useMemo(() => {
    const statuses: Record<string, PlaybookStepRunStatus> = {};
    // Later passes overwrite earlier ones, so a looped node shows its newest state.
    for (const step of steps) statuses[stepNodeId(step.stepId)] = step.status;
    return statuses;
  }, [steps]);

  useEffect(() => {
    if (!needsTidy || !savedPositions || !graph) return undefined;
    let cancelled = false;
    const keep = (positions: PlaybookLayoutPositions) => {
      if (!cancelled) setTidied({ source: savedPositions, positions });
    };
    layoutPlaybookGraph(graph).then(keep, () => keep(savedPositions));
    return () => {
      cancelled = true;
    };
  }, [needsTidy, savedPositions, graph]);

  // React Flow fits the graph once, when it mounts. So it mounts with its final positions, and only
  // while the map is on screen: a hidden container has no size to fit into.
  const ready = Boolean(graph) && !layoutQuery.isPending && (!needsTidy || tidiedPositions !== null);
  if (ready && active && !canvasMounted) setCanvasMounted(true);
  if (!active && notRunNodeId) setNotRunNodeId(null);

  const attention = attentionStep(run);
  const summaryStep = attention ?? focus;
  const waiting = summaryStep ? personWaitLabel(run, summaryStep) : null;
  const notRunNode = notRunNodeId && !latestStepForNode(steps, notRunNodeId)
    ? graph?.nodes.find((node) => node.id === notRunNodeId)
    : undefined;

  const selectNode = (nodeId: string | null) => {
    const step = nodeId ? latestStepForNode(steps, nodeId) : null;
    if (step) onOpenStep(step.id);
    else setNotRunNodeId(nodeId);
  };

  return (
    <>
      <div
        className={styles.statusLine}
        data-waiting={waiting ? 'true' : undefined}
        {...{ 'data-testid': 'playbook-run-console-map-summary' }}
      >
        <span className={styles.statusText}>
          {summaryStep ? (
            <>
              <strong>{summaryStep.title ?? stepMeta(summaryStep.stepType).title}</strong>
              {` · ${waiting ?? stepStatusLabel(summaryStep.status)}`}
              {summaryStep.startedAt
                ? ` · ${duration(summaryStep.startedAt, summaryStep.completedAt, now)}`
                : ''}
            </>
          ) : 'This run has no steps yet.'}
        </span>
        <span className={styles.hint} role="status" {...{ 'data-testid': 'playbook-run-console-map-not-run' }}>
          {notRunNode
            ? `${notRunNode.title?.trim() || stepMeta(notRunNode.stepType).title} has not run yet, so there is nothing to open.`
            : ''}
        </span>
        <button
          type="button"
          className={styles.back}
          onClick={() => (attention ? onOpenStep(attention.id) : onBackToWorkspace())}
          {...{ 'data-testid': 'playbook-run-console-map-focus' }}
        >
          {attention ? 'Go to this step' : 'Back to workspace'}
        </button>
      </div>
      <div className={styles.canvas}>
        {canvasMounted && graph ? (
          <div className={styles.canvasFill}>
            <PlaybookCanvas
              graph={graph}
              positions={tidiedPositions ?? savedPositions ?? NO_POSITIONS}
              stepLabels={stepLabels}
              readOnly
              stepStatusByNodeId={statusByNodeId}
              selectedNodeId={focus ? stepNodeId(focus.stepId) : null}
              onSelectNode={selectNode}
            />
          </div>
        ) : (
          <p className={styles.message} role={graphFailed ? 'alert' : undefined}>
            {graphFailed ? 'Could not load the map.' : 'Loading the map…'}
          </p>
        )}
      </div>
    </>
  );
};

export default PlaybookRunConsoleMap;
