/**
 * The run console: where a person follows one run and acts on it.
 *
 * Left, the run's steps in the order they ran. Right, the step the user picked, or the one that
 * needs attention, with its log, its input and output, and any decision or chat it is waiting on.
 * The flow map is a strip the user opens on demand; it is not the primary surface.
 */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import type { PlaybookGraph, PlaybookLayoutPositions } from '../../shared/types/playbook';
import { layoutPlaybookGraph, positionsOverlap } from '../utils/playbookCanvasLayout';
import { relativeTime, runStatusLabel, stepStatusLabel } from './playbookStatusFormat';
import { usePlaybookRun, usePlaybookStepOutput } from '../hooks/usePlaybookRuns';
import { usePlaybookRunInvalidation } from '../hooks/usePlaybookRunInvalidation';
import {
  usePlaybookStepPalette,
  usePlaybookVersionGraph,
  usePlaybookVersionLayout,
} from '../hooks/usePlaybookCanvas';
import { PlaybookRunActions } from './PlaybookRunActions';
import { PlaybookCanvas } from './PlaybookCanvas';
import { ArtifactUsageStrip } from './ArtifactUsageStrip';
import { PlaybookLiveStepPanel } from './PlaybookLiveStepPanel';
import { StatusIcon, duration, useNow } from './PlaybookStepDetailDrawer';
import { stepMeta } from './playbookStepCatalog';
import {
  approvalReportSource,
  reportText,
  type ApprovalReportSource,
} from '../utils/playbookApprovalReport';
import {
  WAITING_ON_LABEL,
  attentionStep,
  focusedStep,
  groupTimelineSteps,
} from './playbookRunConsoleModel';
import styles from './PlaybookRunConsolePage.module.css';

const EMPTY_GRAPH: PlaybookGraph = { nodes: [], edges: [] };
const LIVE_RUN_STATUSES = ['queued', 'running', 'suspended'];
const noop = () => {};

/** The approval's report, fetched when the earlier step's output was too large to keep on its row. */
function useApprovalReport(
  project: string,
  runId: string,
  source: ApprovalReportSource | null,
): { report: string | null; status: 'pending' | 'ready' | 'load-failed' } {
  const savedStepRunId = source?.kind === 'saved' ? source.stepRunId : null;
  const saved = usePlaybookStepOutput(project, runId, savedStepRunId, savedStepRunId !== null);
  if (source?.kind === 'inline') return { report: source.report, status: 'ready' };
  if (!savedStepRunId) return { report: null, status: 'ready' };
  if (saved.isError) return { report: null, status: 'load-failed' };
  const report = reportText(saved.data);
  return { report, status: report || saved.data ? 'ready' : 'pending' };
}

interface PlaybookRunConsolePageProps {
  project: string;
  runId: string;
}

export const PlaybookRunConsolePage: React.FC<PlaybookRunConsolePageProps> = ({ project, runId }) => {
  const run = usePlaybookRun(project, runId);
  usePlaybookRunInvalidation(project, runId, true);

  const [selectedStepRunId, setSelectedStepRunId] = useState<string | null>(null);
  const [selectedPassByGroup, setSelectedPassByGroup] = useState<Record<string, number>>({});
  const [showMap, setShowMap] = useState(false);

  const definitionId = run.data?.definitionId ?? null;
  const versionId = run.data?.definitionVersionId ?? null;
  const graphQuery = usePlaybookVersionGraph(project, definitionId, versionId, true);
  const layoutQuery = usePlaybookVersionLayout(project, definitionId, versionId, showMap);
  const palette = usePlaybookStepPalette(project, showMap);
  const now = useNow(run.data ? LIVE_RUN_STATUSES.includes(run.data.status) : false);

  const savedPositions = layoutQuery.data?.positions;
  const versionGraph = graphQuery.data?.graph;
  // The tidied layout is tagged with the saved positions it was computed from, so a stale one is
  // ignored rather than reset inside the effect.
  const [tidied, setTidied] = useState<{
    source: PlaybookLayoutPositions;
    positions: PlaybookLayoutPositions;
  } | null>(null);
  useEffect(() => {
    if (!showMap || !savedPositions || !versionGraph || !positionsOverlap(savedPositions)) {
      return undefined;
    }
    let cancelled = false;
    void layoutPlaybookGraph(versionGraph).then((next) => {
      if (!cancelled) setTidied({ source: savedPositions, positions: next });
    });
    return () => {
      cancelled = true;
    };
  }, [showMap, savedPositions, versionGraph]);

  const graph = graphQuery.data?.graph ?? EMPTY_GRAPH;
  const steps = run.data?.steps ?? [];
  const focus = run.data ? focusedStep(run.data, selectedStepRunId) : null;
  const attention = run.data ? attentionStep(run.data) : null;
  const graphReady = Boolean(graphQuery.data);
  const report = useApprovalReport(
    project,
    runId,
    graphReady && focus ? approvalReportSource(steps, graph.edges, focus.stepId) : null,
  );

  if (run.isPending) {
    return <p className={styles.loading}>Loading run…</p>;
  }
  if (run.isError || !run.data) {
    return <p className={styles.error}>Could not load this run.</p>;
  }

  const data = run.data;
  const suspension = data.suspension;
  const suspendedStep = suspension
    ? steps.find((step) => step.stepId === suspension.stepId && step.status === 'suspended') ?? null
    : null;
  // The workspace already shows a parked step's decision or chat, so the banner only points there
  // when the user is looking at something else.
  const showWaitingBanner = Boolean(suspendedStep && focus && suspendedStep.id !== focus.id);
  const showJumpToAttention = Boolean(attention && focus && attention.id !== focus.id);
  const shortId = data.runId.slice(0, 8);
  const openStep = (stepRunId: string) => setSelectedStepRunId(stepRunId);

  const positions =
    (tidied && tidied.source === savedPositions ? tidied.positions : savedPositions) ?? {};
  const reportStatus = !graphReady
    ? graphQuery.isError ? 'unavailable' : 'pending'
    : report.status;

  return (
    <div className={styles.page} {...{ 'data-testid': 'playbook-run-console' }}>
      <header className={styles.header}>
        <Link
          to={`/playbooks/${data.definitionId}`}
          className={styles.back}
          aria-label="Back to playbook dashboard"
          {...{ 'data-testid': 'playbook-run-console-back' }}
        >
          <ArrowLeft size={16} aria-hidden />
        </Link>
        <div className={styles.titleBlock}>
          <nav className={styles.crumbs} aria-label="Breadcrumb">
            <Link to="/playbooks" {...{ 'data-testid': 'playbook-run-console-crumb-playbooks' }}>
              Playbooks
            </Link>
            {' / '}
            <Link
              to={`/playbooks/${data.definitionId}`}
              {...{ 'data-testid': 'playbook-run-console-crumb-definition' }}
            >
              {data.definitionName}
            </Link>
            {' / '}
            <span>Run #{shortId}</span>
          </nav>
          <h1 className={styles.title}>Run #{shortId}</h1>
          <p className={styles.meta}>
            <span className={styles.statusPill} data-status={data.status}>
              {runStatusLabel(data.status)}
            </span>
            <span>version {data.versionNumber}</span>
            <span>started {relativeTime(data.startedAt)} by {data.initiatorUserId}</span>
            <span>{duration(data.startedAt, data.completedAt, now)}</span>
          </p>
          <ArtifactUsageStrip
            endpoint={`/api/playbooks/runs/${encodeURIComponent(runId)}/usage?project=${encodeURIComponent(project)}`}
            visible
            {...{ 'data-testid': 'playbook-run-console-usage' }}
          />
        </div>
        <div className={styles.toolbar}>
          <button
            type="button"
            className={styles.toolbarButton}
            aria-pressed={showMap}
            onClick={() => setShowMap((open) => !open)}
            {...{ 'data-testid': 'playbook-run-console-map-toggle' }}
          >
            {showMap ? 'Hide flow map' : 'Show flow map'}
          </button>
          <PlaybookRunActions run={data} variant="toolbar" />
        </div>
      </header>

      {showMap ? (
        <section className={styles.mapStrip} aria-label="Flow map" {...{ 'data-testid': 'playbook-run-console-map' }}>
          {graphQuery.isPending ? (
            <p className={styles.loading}>Loading graph…</p>
          ) : (
            <PlaybookCanvas
              graph={graph}
              positions={positions}
              stepLabels={Object.fromEntries(
                (palette.data?.items ?? []).map((item) => [item.stepType, item.label]),
              )}
              readOnly
              stepStatusByNodeId={Object.fromEntries(steps.map((step) => [step.stepId, step.status]))}
              selectedNodeId={focus?.stepId ?? null}
              onSelectNode={(nodeId) => {
                const step = nodeId ? steps.find((candidate) => candidate.stepId === nodeId) : undefined;
                if (step) openStep(step.id);
              }}
            />
          )}
          {focus ? (
            <div
              className={styles.banner}
              role="region"
              aria-label="Selected step summary"
              {...{ 'data-testid': 'playbook-run-console-map-summary' }}
            >
              <span>
                <strong>{focus.title ?? stepMeta(focus.stepType).title}</strong>
                {' · '}
                {stepStatusLabel(focus.status)}
                {focus.startedAt ? ` · ${duration(focus.startedAt, focus.completedAt, now)}` : ''}
              </span>
              <button
                type="button"
                className={styles.toolbarButton}
                onClick={() => setShowMap(false)}
                {...{ 'data-testid': 'playbook-run-console-map-focus' }}
              >
                Focus workspace
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {showWaitingBanner && suspendedStep && suspension ? (
        <div className={styles.banner} role="status" {...{ 'data-testid': 'playbook-run-console-waiting' }}>
          <span>
            This run is waiting on {WAITING_ON_LABEL[suspension.reason]} in{' '}
            {suspendedStep.title ?? stepMeta(suspendedStep.stepType).title}.
          </span>
          <button
            type="button"
            className={styles.toolbarButton}
            onClick={() => openStep(suspendedStep.id)}
            {...{ 'data-testid': 'playbook-run-console-open-step' }}
          >
            Open step
          </button>
        </div>
      ) : null}

      <div className={styles.body}>
        <nav className={styles.timelinePane} aria-label="Run steps">
          <div className={styles.timelineHeader}>
            <span>Steps</span>
            {showJumpToAttention && attention ? (
              <button
                type="button"
                className={styles.linkButton}
                onClick={() => openStep(attention.id)}
                {...{ 'data-testid': 'playbook-run-console-jump' }}
              >
                Jump to current step
              </button>
            ) : null}
          </div>
          {steps.length === 0 ? (
            <p className={styles.empty}>This run has no steps yet.</p>
          ) : (
            <ol className={styles.timeline}>
              {groupTimelineSteps(steps).map((entry) => {
                if (entry.kind === 'single') {
                  const { step, index } = entry;
                  return (
                    <li key={step.id}>
                      <button
                        type="button"
                        className={styles.timelineItem}
                        data-status={step.status}
                        aria-current={focus?.id === step.id ? 'step' : undefined}
                        onClick={() => openStep(step.id)}
                        {...{ 'data-testid': 'playbook-run-console-step' }}
                      >
                        <span className={styles.stepIndex}>{index}</span>
                        <span className={styles.stepText}>
                          <span className={styles.stepTitle}>{step.title ?? stepMeta(step.stepType).title}</span>
                          <span className={styles.stepMeta}>
                            <StatusIcon status={step.status} size={12} /> {stepStatusLabel(step.status)}
                            {step.startedAt ? ` · ${duration(step.startedAt, step.completedAt, now)}` : ''}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                }

                const focusedPass = entry.passes.find((p) =>
                  p.steps.some((item) => item.step.id === focus?.id),
                )?.passNumber;
                const activePassNumber =
                  selectedPassByGroup[entry.key]
                  ?? focusedPass
                  ?? entry.passes[entry.passes.length - 1]?.passNumber;
                const activePass =
                  entry.passes.find((p) => p.passNumber === activePassNumber) ?? entry.passes[0];

                return (
                  <li
                    key={entry.key}
                    className={styles.loopGroup}
                    {...{ 'data-testid': 'playbook-run-console-loop-group' }}
                  >
                    <div className={styles.passBar} role="tablist" aria-label="Loop passes">
                      {entry.passes.map((pass) => (
                        <button
                          key={pass.passNumber}
                          type="button"
                          role="tab"
                          aria-selected={pass.passNumber === activePass?.passNumber}
                          className={`${styles.passButton} ${pass.passNumber === activePass?.passNumber ? styles.passButtonActive : ''}`}
                          onClick={() =>
                            setSelectedPassByGroup((prev) => ({
                              ...prev,
                              [entry.key]: pass.passNumber,
                            }))
                          }
                          {...{ 'data-testid': `playbook-run-console-loop-pass-${pass.passNumber}` }}
                        >
                          Pass {pass.passNumber}
                        </button>
                      ))}
                    </div>
                    <ol className={styles.loopPassSteps}>
                      {(activePass?.steps ?? []).map(({ step, index }) => (
                        <li key={step.id}>
                          <button
                            type="button"
                            className={styles.timelineItem}
                            data-status={step.status}
                            aria-current={focus?.id === step.id ? 'step' : undefined}
                            onClick={() => openStep(step.id)}
                            {...{ 'data-testid': 'playbook-run-console-step' }}
                          >
                            <span className={styles.stepIndex}>{index}</span>
                            <span className={styles.stepText}>
                              <span className={styles.stepTitle}>{step.title ?? stepMeta(step.stepType).title}</span>
                              <span className={styles.stepMeta}>
                                <StatusIcon status={step.status} size={12} /> {stepStatusLabel(step.status)}
                                {step.startedAt ? ` · ${duration(step.startedAt, step.completedAt, now)}` : ''}
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ol>
                  </li>
                );
              })}
            </ol>
          )}
        </nav>

        <section className={styles.workspace} aria-label="Step workspace">
          {focus ? (
            <PlaybookLiveStepPanel
              key={focus.id}
              project={project}
              runId={runId}
              step={focus}
              suspension={suspension}
              report={report.report}
              reportStatus={reportStatus}
              stepConfig={graph.nodes.find((node) => node.id === focus.stepId)?.config ?? null}
              expanded
              inline
              onExpandedChange={noop}
              onClose={noop}
              {...{ 'data-testid': 'playbook-run-console-workspace' }}
            />
          ) : null}
        </section>
      </div>
    </div>
  );
};

export default PlaybookRunConsolePage;
