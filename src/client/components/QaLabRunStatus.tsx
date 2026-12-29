import React from 'react';
import type { QaLabCaseRunStatus, QaLabRunStatus } from '../../shared/types/qaLab';
import { useStartCaseRun } from '../hooks/useQaLab';
import styles from './QaLabRunStatus.module.css';

const STATUS_CLASS: Record<QaLabRunStatus, string> = {
  active: styles.active,
  resume: styles.resume,
  pass: styles.pass,
  fail: styles.fail,
  other: styles.other,
  unavailable: styles.other,
};

/** The run statuses read for a suite. */
export interface SuiteRunStatuses {
  byCase: Map<string, QaLabCaseRunStatus>;
  isLoading: boolean;
  isError: boolean;
}

/** Every case shows a status: the one read for it, else why there is none, else Active. */
export function caseRunStatus(localCaseId: string, statuses: SuiteRunStatuses): QaLabCaseRunStatus {
  const status = statuses.byCase.get(localCaseId);
  if (status) return status;
  const none = { localCaseId, runnable: false, runUrl: null, testCaseUrl: '' };
  if (statuses.isError) return { ...none, status: 'unavailable', label: 'Status not available' };
  if (statuses.isLoading) return { ...none, status: 'unavailable', label: 'Loading status…' };
  return { ...none, status: 'active', label: 'Active' };
}

/** A finished case needs a new run before it can be tested again. */
export function isFinishedRun(status: QaLabRunStatus | undefined): boolean {
  return status === 'pass' || status === 'fail' || status === 'other';
}

/** Where to finish by hand when Apex cannot: the paused run, or the Test Case when there is none. */
export function runFallbackUrl(status: QaLabCaseRunStatus | null): string | null {
  if (!status) return null;
  return (status.status === 'resume' ? status.runUrl : null) ?? (status.testCaseUrl || null);
}

interface QaLabRunStatusBadgeProps {
  status: Pick<QaLabCaseRunStatus, 'status' | 'label' | 'local'>;
  localCaseId: string;
}

export const QaLabRunStatusBadge: React.FC<QaLabRunStatusBadgeProps> = ({ status, localCaseId }) => (
  <span
    className={`${styles.badge} ${STATUS_CLASS[status.status]}`}
    title={status.local ? 'Saved in Apex, not sent to Azure DevOps yet' : 'Test run status'}
    {...{ 'data-testid': `qa-lab-run-status-${localCaseId}` }}
  >
    {status.label}
  </span>
);

interface QaLabRunActionProps {
  project: string;
  suiteId: string;
  status: QaLabCaseRunStatus;
  /** Called when the run panel can open. */
  onReady: () => void;
  /** Called with null when an attempt starts, and with the message when it fails. */
  onError: (message: string | null) => void;
}

/** The one run action that fits the case's status: Run, Resume, or Start new run. */
export const QaLabRunAction: React.FC<QaLabRunActionProps> = ({ project, suiteId, status, onReady, onError }) => {
  const { localCaseId } = status;
  const { resume, startNew } = useStartCaseRun(project, suiteId, localCaseId);
  const busy = resume.isPending || startNew.isPending;
  if (!status.runnable || status.status === 'unavailable') return null;
  // A result saved only in Apex stays editable in the run panel, so there is no new run to start.
  if (status.local && isFinishedRun(status.status)) return null;

  const start = async (action: (() => Promise<unknown>) | null) => {
    onError(null);
    try {
      if (action) await action();
      onReady();
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The run could not be opened');
    }
  };

  const { label, busyLabel, action } = status.status === 'resume'
    // Results saved in Apex load with the panel; only a run in Azure DevOps has to be fetched.
    ? { label: 'Resume', busyLabel: 'Resuming…', action: status.local ? null : () => resume.mutateAsync() }
    : isFinishedRun(status.status)
      ? { label: 'Start new run', busyLabel: 'Starting…', action: () => startNew.mutateAsync() }
      : { label: 'Run', busyLabel: 'Run', action: null };

  return (
    <button
      type="button"
      className={styles.action}
      disabled={busy}
      aria-label={`${label} ${localCaseId}`}
      onClick={() => { void start(action); }}
      {...{ 'data-testid': `qa-lab-run-action-${localCaseId}` }}
    >
      {busy ? busyLabel : label}
    </button>
  );
};

interface QaLabRunErrorProps {
  message: string;
  url: string | null;
  localCaseId: string;
}

/** A failed run action, with a link to finish the run in Azure DevOps. */
export const QaLabRunError: React.FC<QaLabRunErrorProps> = ({ message, url, localCaseId }) => (
  <p className={styles.error} role="alert" {...{ 'data-testid': `qa-lab-run-error-${localCaseId}` }}>
    {message}
    {url && (
      <>
        {' '}
        <a href={url} target="_blank" rel="noreferrer" {...{ 'data-testid': `qa-lab-run-error-link-${localCaseId}` }}>
          Open in Azure DevOps
        </a>
      </>
    )}
  </p>
);
