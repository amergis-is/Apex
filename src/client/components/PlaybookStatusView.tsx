/**
 * The Playbook status view — the only client surface in Epic 1.
 *
 * Its data path runs entirely against the Apex-owned projection, which is what makes the view
 * itself the evidence for BR-001 rather than a claim about it: if this renders correctly with every
 * engine table dropped, nothing outside the wrapper needed the engine's store. Exit criterion E4
 * drops them and asks again.
 *
 * The expanded detail adds only Phase 1's cancel/retry controls. The status projection remains the
 * source of truth; action mutations invalidate and re-read it rather than editing cached rows.
 */
import React, { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { PlaybookRunList } from './PlaybookRunList';
import {
  usePlaybookInitiatorRunProbe,
  usePlaybookRuns,
} from '../hooks/usePlaybookRuns';
import styles from './PlaybookStatusView.module.css';

interface PlaybookStatusViewProps {
  selectedProject: string;
}

type RunListScope = 'my' | 'everyone';

export const PlaybookStatusView: React.FC<PlaybookStatusViewProps> = ({
  selectedProject,
}) => {
  const assignedFilter =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('filter') ===
      'assigned-to-me'
      ? ('assigned-to-me' as const)
      : undefined;

  const [scope, setScope] = useState<RunListScope | 'pending'>(
    assignedFilter ? 'everyone' : 'pending'
  );

  const probe = usePlaybookInitiatorRunProbe(selectedProject, !assignedFilter);

  useEffect(() => {
    if (assignedFilter || scope !== 'pending' || !probe.isSuccess) return;
    setScope(probe.data.total === 0 ? 'everyone' : 'my');
  }, [assignedFilter, scope, probe.isSuccess, probe.data?.total]);

  const listFilter =
    assignedFilter ??
    (scope === 'my' ? ('initiated-by-me' as const) : undefined);

  const listReady = Boolean(assignedFilter) || scope !== 'pending';

  const { data, isPending, isError, error, refetch } = usePlaybookRuns(
    selectedProject,
    listFilter,
    { enabled: listReady }
  );

  const showScopeToggle = !assignedFilter && scope !== 'pending';
  const loading =
    (!assignedFilter && (scope === 'pending' || probe.isPending)) ||
    (listReady && isPending);

  const hint = assignedFilter
    ? `Pending Playbook gates assigned to you in ${selectedProject}.`
    : scope === 'my'
      ? `Your Playbook runs in ${selectedProject}.`
      : `All Playbook runs in ${selectedProject}, read from Apex's own tables.`;

  return (
    <div className={styles.view} {...{ 'data-testid': 'playbook-status-view' }}>
      <header className={styles.header}>
        <a
          href="/playbooks"
          className={styles.backLink}
          data-testid="playbook-runs-back"
        >
          <ArrowLeft size={14} aria-hidden /> Playbooks
        </a>
        <h1 className={styles.title}>Playbook runs</h1>
        <p className={styles.hint}>{hint}</p>
        {assignedFilter ? (
          <a
            href="/playbooks?view=runs"
            data-testid="playbook-clear-assigned-filter"
          >
            Show all runs
          </a>
        ) : null}
        {showScopeToggle ? (
          <div
            className={styles.scopeToggle}
            role="group"
            aria-label="Playbook run list scope"
          >
            <button
              type="button"
              className={`${styles.scopeSegment}${scope === 'my' ? ` ${styles.scopeSegmentActive}` : ''}`}
              aria-pressed={scope === 'my'}
              onClick={() => setScope('my')}
              data-testid="playbook-runs-scope-my"
            >
              My runs
            </button>
            <button
              type="button"
              className={`${styles.scopeSegment}${scope === 'everyone' ? ` ${styles.scopeSegmentActive}` : ''}`}
              aria-pressed={scope === 'everyone'}
              onClick={() => setScope('everyone')}
              data-testid="playbook-runs-scope-everyone"
            >
              Everyone
            </button>
          </div>
        ) : null}
      </header>

      {loading ? (
        <p
          className={styles.loading}
          {...{ 'data-testid': 'playbook-runs-loading' }}
        >
          Loading Playbook runs…
        </p>
      ) : isError ? (
        <div
          className={styles.error}
          role="status"
          {...{ 'data-testid': 'playbook-runs-error' }}
        >
          <p>Could not load Playbook runs. {error?.message}</p>
          <button
            type="button"
            className={styles.retry}
            onClick={() => void refetch()}
            {...{ 'data-testid': 'playbook-runs-retry' }}
          >
            Try again
          </button>
        </div>
      ) : data && data.runs.length > 0 ? (
        <>
          <PlaybookRunList runs={data.runs} project={selectedProject} />

          {/*
           * Shown only when rows are actually hidden. The PRD's data-volume requirement is that
           * the total above the cap is accurate — a view claiming "20 runs" when there are 300 is
           * worse than one showing 20 and saying so.
           */}
          {data.total > data.runs.length ? (
            <p
              className={styles.total}
              {...{ 'data-testid': 'playbook-runs-total' }}
            >
              Showing {data.runs.length} of {data.total} runs.
            </p>
          ) : null}
        </>
      ) : scope === 'my' && !assignedFilter ? (
        <div
          className={styles.empty}
          {...{ 'data-testid': 'playbook-runs-empty-my' }}
        >
          <p>You have no Playbook runs in this project.</p>
          <button
            type="button"
            className={styles.retry}
            onClick={() => setScope('everyone')}
            data-testid="playbook-runs-switch-everyone"
          >
            Show everyone&apos;s runs
          </button>
        </div>
      ) : (
        // An empty project is a normal state, not a failure. PBI-002's third criterion exists
        // because rendering an error here is the easy mistake.
        <p
          className={styles.empty}
          {...{ 'data-testid': 'playbook-runs-empty-state' }}
        >
          No Playbook runs in this project yet.
        </p>
      )}
    </div>
  );
};

export default PlaybookStatusView;
