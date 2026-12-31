/**
 * Every problem the server's check found in the graph on screen, with a way to jump to the step.
 * A step shows its own problems in the settings panel; this is the whole list in one place,
 * including problems that belong to a connection or to the graph rather than to one step.
 */
import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Settings, TriangleAlert } from 'lucide-react';
import type { PlaybookDryRunIssue, PlaybookSetupGap } from '../../shared/types/playbook';
import styles from './PlaybookBuilder.module.css';

interface PlaybookIssueSummaryProps {
  issues: readonly PlaybookDryRunIssue[];
  /** What the project must complete. It is not a fault in the graph. */
  setup?: readonly PlaybookSetupGap[];
  onSelectNode: (nodeId: string) => void;
  'data-testid'?: string;
}

export const PlaybookIssueSummary: React.FC<PlaybookIssueSummaryProps> = ({
  issues,
  setup = [],
  onSelectNode,
  'data-testid': testId = 'playbook-issue-summary',
}) => {
  const [open, setOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  if (issues.length === 0 && setup.length === 0) return null;

  return (
    <section className={styles.issueSummary} {...{ 'data-testid': testId }}>
      {issues.length > 0 ? <button
        type="button"
        className={styles.issueSummaryToggle}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        {...{ 'data-testid': 'playbook-issue-summary-toggle' }}
      >
        <TriangleAlert size={14} aria-hidden />
        {issues.length === 1 ? '1 problem to fix before publishing' : `${issues.length} problems to fix before publishing`}
        {open ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
      </button> : null}
      {open && issues.length > 0 ? (
        <ul className={styles.issueSummaryList} {...{ 'data-testid': 'playbook-issue-summary-list' }}>
          {issues.map((issue) => (
            <li
              key={`${issue.nodeId}-${issue.edge?.from ?? ''}-${issue.edge?.to ?? ''}-${issue.message}`}
              className={styles.issueSummaryItem}
            >
              {issue.nodeId ? (
                <button
                  type="button"
                  className={styles.issueNode}
                  onClick={() => onSelectNode(issue.nodeId)}
                  title="Show this step"
                  {...{ 'data-testid': `playbook-issue-summary-node-${issue.nodeId}` }}
                >
                  {issue.nodeId}
                </button>
              ) : null}
              <span className={styles.issueMessage}>{issue.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {setup.length > 0 ? (
        <button
          type="button"
          className={styles.issueSummaryToggle}
          data-kind="setup"
          aria-expanded={setupOpen}
          onClick={() => setSetupOpen((current) => !current)}
          {...{ 'data-testid': 'playbook-setup-summary-toggle' }}
        >
          <Settings size={14} aria-hidden />
          Project setup to complete ({setup.length})
          {setupOpen ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
        </button>
      ) : null}
      {setupOpen && setup.length > 0 ? (
        <ul className={styles.issueSummaryList} {...{ 'data-testid': 'playbook-setup-summary-list' }}>
          {setup.map((gap) => (
            <li key={gap.stepId} className={styles.issueSummaryItem}>
              <button
                type="button"
                className={styles.issueNode}
                onClick={() => onSelectNode(gap.stepId)}
                title="Show this step"
                {...{ 'data-testid': `playbook-setup-summary-node-${gap.stepId}` }}
              >
                {gap.stepTitle}
              </button>
              <span className={styles.issueMessage}>{gap.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
};

export default PlaybookIssueSummary;
