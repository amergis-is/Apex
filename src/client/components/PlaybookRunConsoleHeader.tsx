/**
 * The run page header: which run this is and how it stands on the first row, who started it and how
 * long it has taken on the second. Version, tokens and cost stay behind Run details.
 */
import React, { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import type { PlaybookRunDetail } from '../../shared/types/playbook';
import { ArtifactUsageStrip } from './ArtifactUsageStrip';
import { outcomeDisplayLabel, playbookRunResult } from '../utils/playbookRunResult';
import { PlaybookRunActions } from './PlaybookRunActions';
import { PlaybookRunViewSwitch } from './PlaybookRunViewSwitch';
import { duration } from './PlaybookStepDetailDrawer';
import { absoluteTime, relativeTime, runStatusLabel } from './playbookStatusFormat';
import type { PlaybookRunView } from './playbookRunConsoleModel';
import styles from './PlaybookRunConsoleHeader.module.css';

interface PlaybookRunConsoleHeaderProps {
  project: string;
  run: PlaybookRunDetail;
  now: number;
  view: PlaybookRunView;
  onViewChange: (view: PlaybookRunView) => void;
  onOpenStep: (stepRunId: string) => void;
}

export const PlaybookRunConsoleHeader: React.FC<PlaybookRunConsoleHeaderProps> = ({
  project,
  run,
  now,
  view,
  onViewChange,
  onOpenStep,
}) => {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const initiator = run.initiatorName?.trim();
  const result = playbookRunResult(run);
  const needsWork = run.status === 'completed' && Boolean(result?.needsAttention);

  return (
    <header className={styles.header}>
      <div className={styles.row}>
        <Link
          to={`/playbooks/${run.definitionId}`}
          className={styles.back}
          aria-label="Back to playbook dashboard"
          title="Back to playbook dashboard"
          {...{ 'data-testid': 'playbook-run-console-back' }}
        >
          <ArrowLeft size={16} aria-hidden />
        </Link>
        <div className={styles.identity}>
          <div className={styles.titleRow}>
            <nav className={styles.crumb} aria-label="Breadcrumb">
              <Link to="/playbooks" {...{ 'data-testid': 'playbook-run-console-crumb-playbooks' }}>
                Playbooks
              </Link>
              <span aria-hidden> /</span>
            </nav>
            <h1 className={styles.title} title={run.definitionName}>{run.definitionName}</h1>
            <span className={styles.statusPill} data-status={needsWork ? 'suspended' : run.status}>
              {needsWork && result?.outcome
                ? `Completed · ${outcomeDisplayLabel(result.outcome)}`
                : runStatusLabel(run.status)}
            </span>
          </div>
          <div className={styles.meta}>
            <span>Run #{run.runId.slice(0, 8)}</span>
            {run.actingUserId ? (
              <span {...{ 'data-testid': 'playbook-run-console-acting-user' }}>
                Acts as {run.actingUserName?.trim() || 'an administrator'} since a retry
              </span>
            ) : null}
            <span
              className={styles.started}
              title={`Started ${absoluteTime(run.startedAt)}${initiator ? ` by ${initiator}` : ''}`}
              {...{ 'data-testid': 'playbook-run-console-started' }}
            >
              Started {relativeTime(run.startedAt)}
              {initiator ? ` by ${initiator}` : ''}
            </span>
            <span aria-label="Elapsed time">{duration(run.startedAt, run.completedAt, now)}</span>
            <button
              type="button"
              className={styles.detailsToggle}
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              onClick={() => setDetailsOpen((open) => !open)}
              {...{ 'data-testid': 'playbook-run-console-details-toggle' }}
            >
              Run details
              <ChevronDown size={14} aria-hidden className={styles.chevron} />
            </button>
          </div>
        </div>
        <div className={styles.toolbar}>
          {/* data-testid-exempt — PlaybookRunViewSwitch owns the playbook-run-console-view-switch root id */}
          <PlaybookRunViewSwitch view={view} onChange={onViewChange} />
          <PlaybookRunActions run={run} variant="toolbar" />
        </div>
      </div>
      {result ? (
        <div
          className={styles.result}
          role="region"
          aria-label="Run result"
          data-attention={result.needsAttention || result.statusNotes.some((note) => note.attention) ? 'true' : undefined}
          {...{ 'data-testid': 'playbook-run-result' }}
        >
          {result.outcome ? <strong>Result: {outcomeDisplayLabel(result.outcome)}</strong> : null}
          {result.links.map((link, index) => (
            <a
              key={link.url}
              href={link.url}
              target="_blank"
              rel="noreferrer"
              {...{ 'data-testid': `playbook-run-result-link-${index}` }}
            >
              {link.label}
            </a>
          ))}
          {result.statusNotes.map((note) => (
            <span key={note.text}>{note.text}</span>
          ))}
          {result.outcomeStepRunId ? (
            <button
              type="button"
              className={styles.resultButton}
              onClick={() => { if (result.outcomeStepRunId) onOpenStep(result.outcomeStepRunId); }}
              {...{ 'data-testid': 'playbook-run-result-open-step' }}
            >
              Open result step
            </button>
          ) : null}
        </div>
      ) : null}
      <div
        id={detailsId}
        className={styles.details}
        hidden={!detailsOpen}
        {...{ 'data-testid': 'playbook-run-console-details' }}
      >
        <span>Version {run.versionNumber}</span>
        <span>
          Run ID <code className={styles.fullId}>{run.runId}</code>
        </span>
        <ArtifactUsageStrip
          endpoint={`/api/playbooks/runs/${encodeURIComponent(run.runId)}/usage?project=${encodeURIComponent(project)}`}
          visible={detailsOpen}
          {...{ 'data-testid': 'playbook-run-console-usage' }}
        />
      </div>
    </header>
  );
};

export default PlaybookRunConsoleHeader;
