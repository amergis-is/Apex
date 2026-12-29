/**
 * The run page: where a person follows one run and acts on it.
 *
 * Two views of the same run share the space under the header. Workspace, the default, has the step
 * list and the picked step with its chat, decision or log. Map shows the whole graph at full size.
 * The workspace stays mounted behind the map, so a half-typed message survives the switch.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { PlaybookGraph } from '../../shared/types/playbook';
import { usePlaybookRun, usePlaybookStepOutput } from '../hooks/usePlaybookRuns';
import { usePlaybookRunInvalidation } from '../hooks/usePlaybookRunInvalidation';
import { usePlaybookVersionGraph } from '../hooks/usePlaybookCanvas';
import { PlaybookLiveStepPanel } from './PlaybookLiveStepPanel';
import { PlaybookRunConsoleHeader } from './PlaybookRunConsoleHeader';
import { PlaybookRunConsoleMap } from './PlaybookRunConsoleMap';
import { PlaybookRunConsoleSteps } from './PlaybookRunConsoleSteps';
import { useNow } from './PlaybookStepDetailDrawer';
import { stepMeta } from './playbookStepCatalog';
import { stepStatusLabel } from './playbookStatusFormat';
import {
  approvalReportSource,
  reportText,
  type ApprovalReportSource,
} from '../utils/playbookApprovalReport';
import {
  LIVE_RUN_STATUSES,
  WAITING_ON_LABEL,
  attentionStep,
  focusedStep,
  paramsWithRunView,
  personWaitLabel,
  runViewFromParams,
  runViewPanelId,
  runViewTabId,
  stepNodeId,
  type PlaybookRunView,
} from './playbookRunConsoleModel';
import styles from './PlaybookRunConsolePage.module.css';

const EMPTY_GRAPH: PlaybookGraph = { nodes: [], edges: [] };
const noop = () => {};
/** React 18 has no `inert` prop type. The empty string sets the attribute. */
const INERT = { inert: '' };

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
  const [searchParams, setSearchParams] = useSearchParams();
  const view = runViewFromParams(searchParams);
  const [selectedStepRunId, setSelectedStepRunId] = useState<string | null>(null);
  const [mapMounted, setMapMounted] = useState(view === 'map');
  const workspaceRef = useRef<HTMLElement>(null);
  const focusWorkspaceNext = useRef(false);
  // The panel mounts again for each step, so the page keeps what the person typed in each chat.
  const [unsentText] = useState(() => new Map<string, string>());

  const run = usePlaybookRun(project, runId);
  usePlaybookRunInvalidation(project, runId, true);
  const definitionId = run.data?.definitionId ?? null;
  const versionId = run.data?.definitionVersionId ?? null;
  const graphQuery = usePlaybookVersionGraph(project, definitionId, versionId, true);
  const now = useNow(run.data ? LIVE_RUN_STATUSES.includes(run.data.status) : false);

  if (view === 'map' && !mapMounted) setMapMounted(true);

  const setView = useCallback(
    (next: PlaybookRunView) => {
      setSearchParams((params) => paramsWithRunView(params, next), { replace: true });
    },
    [setSearchParams],
  );

  // Leaving the map hides the control that was used, so the focus moves to the step it opened.
  useEffect(() => {
    if (view !== 'workspace' || !focusWorkspaceNext.current) return;
    focusWorkspaceNext.current = false;
    workspaceRef.current?.focus({ preventScroll: true });
  }, [view]);

  const graph = graphQuery.data?.graph ?? null;
  const focus = run.data ? focusedStep(run.data, selectedStepRunId) : null;
  const report = useApprovalReport(
    project,
    runId,
    graph && focus ? approvalReportSource(run.data?.steps ?? [], graph.edges, focus.stepId) : null,
  );

  // After a decision the page moves on with the run. Without this the finished step would stay open.
  const picked = run.data?.steps.find((step) => step.id === selectedStepRunId) ?? null;
  const pickedWaits = Boolean(run.data && picked && personWaitLabel(run.data, picked));
  const pickedBefore = useRef<{ id: string; waited: boolean } | null>(null);
  useEffect(() => {
    const before = pickedBefore.current;
    if (picked?.status === 'completed' && before?.id === picked.id && before.waited) {
      setSelectedStepRunId(null);
    }
    // The run can stop waiting one refresh before the step shows as completed.
    const waited = pickedWaits || (before?.id === picked?.id && Boolean(before?.waited));
    pickedBefore.current = picked ? { id: picked.id, waited } : null;
  }, [picked, pickedWaits]);

  // A failed refresh keeps the last data. Only a run that never loaded replaces the page, because
  // unmounting the workspace would drop what the user is typing.
  if (!run.data) {
    return run.isPending ? (
      <p className={styles.loading}>Loading run…</p>
    ) : (
      <p className={styles.error} role="alert">Could not load this run.</p>
    );
  }

  const data = run.data;
  const suspension = data.suspension;
  const attention = attentionStep(data);
  // The workspace already shows the step that needs attention, so the notice is only for another one.
  const elsewhere = attention && focus && attention.id !== focus.id ? attention : null;
  const elsewhereTitle = elsewhere ? elsewhere.title ?? stepMeta(elsewhere.stepType).title : '';
  const waitingElsewhere =
    elsewhere && suspension && elsewhere.status === 'suspended' && suspension.stepId === elsewhere.stepId
      ? suspension
      : null;
  const waitingOn = waitingElsewhere && elsewhere
    ? waitingElsewhere.reason === 'interactive_agent' && !personWaitLabel(data, elsewhere)
      ? 'the agent'
      : WAITING_ON_LABEL[waitingElsewhere.reason]
    : null;
  const chatOpen = focus?.status === 'suspended'
    && suspension?.reason === 'interactive_agent'
    && suspension.stepId === focus.stepId;
  const reportStatus = !graph
    ? graphQuery.isError ? 'unavailable' : 'pending'
    : report.status;

  const leaveMap = () => {
    focusWorkspaceNext.current = true;
    setView('workspace');
  };
  const openFromMap = (stepRunId: string) => {
    setSelectedStepRunId(stepRunId);
    leaveMap();
  };

  const mapShown = view === 'map';

  return (
    <div className={styles.page} {...{ 'data-testid': 'playbook-run-console' }}>
      <PlaybookRunConsoleHeader
        project={project}
        run={data}
        now={now}
        view={view}
        onViewChange={setView}
        onOpenStep={mapShown ? openFromMap : setSelectedStepRunId}
      />

      <div className={styles.views}>
        <div
          id={runViewPanelId('workspace')}
          className={styles.workspaceView}
          role="tabpanel"
          aria-labelledby={runViewTabId('workspace')}
          aria-hidden={mapShown || undefined}
          data-chat={chatOpen ? 'true' : undefined}
          {...(mapShown ? INERT : {})}
          {...{ 'data-testid': 'playbook-run-console-workspace-view' }}
        >
          {elsewhere ? (
            <div
              className={styles.banner}
              role="status"
              data-waiting={waitingOn ? 'true' : undefined}
              {...{ 'data-testid': waitingOn ? 'playbook-run-console-waiting' : 'playbook-run-console-current' }}
            >
              <span>
                {waitingOn
                  ? `This run is waiting on ${waitingOn} in ${elsewhereTitle}.`
                  : `The current step is ${elsewhereTitle} (${stepStatusLabel(elsewhere.status)}).`}
              </span>
              <button
                type="button"
                className={styles.bannerButton}
                onClick={() => setSelectedStepRunId(elsewhere.id)}
                {...{ 'data-testid': waitingOn ? 'playbook-run-console-open-step' : 'playbook-run-console-jump' }}
              >
                {waitingOn ? 'Open step' : 'Jump to current step'}
              </button>
            </div>
          ) : null}
          <div className={styles.body}>
            <PlaybookRunConsoleSteps
              run={data}
              graph={graph ?? EMPTY_GRAPH}
              focusedStepId={focus?.id ?? null}
              now={now}
              onOpenStep={setSelectedStepRunId}
            />
            <section
              ref={workspaceRef}
              className={styles.workspace}
              aria-label="Step workspace"
              tabIndex={-1}
            >
              {focus ? (
                <PlaybookLiveStepPanel
                  key={focus.id}
                  project={project}
                  runId={runId}
                  step={focus}
                  suspension={suspension}
                  report={report.report}
                  reportStatus={reportStatus}
                  unsentText={unsentText}
                  stepConfig={
                    graph?.nodes.find((node) => node.id === stepNodeId(focus.stepId))?.config ?? null
                  }
                  expanded
                  inline
                  onExpandedChange={noop}
                  onClose={noop}
                  {...{ 'data-testid': 'playbook-run-console-workspace' }}
                />
              ) : (
                <p className={styles.empty}>This run has not started a step yet.</p>
              )}
            </section>
          </div>
        </div>

        <div
          id={runViewPanelId('map')}
          className={styles.mapView}
          role="tabpanel"
          aria-labelledby={runViewTabId('map')}
          hidden={!mapShown}
          {...{ 'data-testid': 'playbook-run-console-map' }}
        >
          {mapMounted ? (
            <PlaybookRunConsoleMap
              project={project}
              run={data}
              graph={graph}
              graphFailed={graphQuery.isError && !graph}
              active={mapShown}
              focus={focus}
              now={now}
              onOpenStep={openFromMap}
              onBackToWorkspace={leaveMap}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
};

export default PlaybookRunConsolePage;
