/** The one-line header of the step workspace: what the step is, what it is doing now, and Details. */
import React from 'react';
import { Clock, PanelRight } from 'lucide-react';
import type { PlaybookStepRun } from '../../shared/types/playbook';
import { StatusIcon } from './PlaybookStepDetailDrawer';
import { stepMeta } from './playbookStepCatalog';
import styles from './PlaybookStepHeader.module.css';

interface PlaybookStepHeaderProps {
  step: PlaybookStepRun;
  statusLabel: string;
  /** The agent has work in progress, so the status shows a moving icon. */
  working: boolean;
  elapsed: string;
  detailsId: string;
  detailsOpen: boolean;
  detailsButtonRef: React.RefObject<HTMLButtonElement | null>;
  onToggleDetails: () => void;
}

export const PlaybookStepHeader: React.FC<PlaybookStepHeaderProps> = ({
  step,
  statusLabel,
  working,
  elapsed,
  detailsId,
  detailsOpen,
  detailsButtonRef,
  onToggleDetails,
}) => {
  const meta = stepMeta(step.stepType);
  const Icon = meta.icon;
  return (
    <header className={styles.header}>
      <span className={styles.icon} data-group={meta.group} aria-hidden>
        <Icon size={16} strokeWidth={2} />
      </span>
      <div className={styles.heading}>
        <h2 className={styles.title} title={step.stepId}>{step.title ?? meta.title}</h2>
        {step.title ? <span className={styles.type}>{meta.title}</span> : null}
      </div>
      <span
        className={styles.status}
        data-status={working ? 'running' : step.status}
        role="status"
        {...{ 'data-testid': 'playbook-step-header-status' }}
      >
        <StatusIcon status={working ? 'running' : step.status} size={12} />
        {statusLabel}
      </span>
      {elapsed ? (
        <span className={styles.elapsed} title="Time on this step">
          <Clock size={12} aria-hidden /> {elapsed}
        </span>
      ) : null}
      <button
        ref={detailsButtonRef as React.RefObject<HTMLButtonElement>}
        type="button"
        className={styles.details}
        aria-expanded={detailsOpen}
        aria-controls={detailsOpen ? detailsId : undefined}
        onClick={onToggleDetails}
        {...{ 'data-testid': 'playbook-step-details-toggle' }}
      >
        <PanelRight size={14} aria-hidden /> Details
      </button>
    </header>
  );
};

export default PlaybookStepHeader;
