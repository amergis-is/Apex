/** What a step without a chat, a decision or an agent did, in a few lines. */
import React from 'react';
import type { PlaybookStepRun, PlaybookSuspensionDetail as SuspensionDetail } from '../../shared/types/playbook';
import { readableMarkdown } from '../utils/htmlToMarkdown';
import { MarkdownWithMermaid } from './MarkdownWithMermaid';
import { PlaybookSuspensionDetail } from './PlaybookSuspensionDetail';
import { NotifyDeliveries, stepFailureReason, stepOutputText } from './PlaybookStepDetailDrawer';
import { absoluteTime, stepStatusLabel } from './playbookStatusFormat';
import { httpLink, issueLabel, pullRequestLabel } from '../utils/playbookRunResult';
import styles from './PlaybookStepSummary.module.css';

interface PlaybookStepSummaryProps {
  step: PlaybookStepRun;
  suspension?: SuspensionDetail | null;
  /** The report an approval step was about, so a finished approval shows what was decided on. */
  report?: string | null;
}

const RESULT_FIELDS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'decision', label: 'Decision' },
  { key: 'decidedBy', label: 'Decided by' },
  { key: 'note', label: 'Note' },
  { key: 'matched', label: 'Condition met' },
  { key: 'continuation', label: 'Next' },
  { key: 'outcome', label: 'Outcome' },
  { key: 'checkSummary', label: 'CI checks' },
];

function readable(value: unknown): string | null {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string' || !value.trim()) return null;
  return value.trim();
}

/** The pull request and issue a step produced. */
export const PlaybookStepLinks: React.FC<{ output: Record<string, unknown> | null }> = ({ output }) => {
  const pullRequestUrl = httpLink(output?.pullRequestUrl);
  const issueUrl = httpLink(output?.issueUrl);
  if (!pullRequestUrl && !issueUrl) return null;
  return (
    <p className={styles.links} {...{ 'data-testid': 'playbook-step-links' }}>
      {pullRequestUrl ? (
        <a href={pullRequestUrl} target="_blank" rel="noreferrer" {...{ 'data-testid': 'playbook-step-pull-request' }}>
          {pullRequestLabel(pullRequestUrl)}
        </a>
      ) : null}
      {issueUrl ? (
        <a href={issueUrl} target="_blank" rel="noreferrer" {...{ 'data-testid': 'playbook-step-issue' }}>
          {issueLabel(output?.issueNumber)}
        </a>
      ) : null}
    </p>
  );
};

export const PlaybookStepFailure: React.FC<{ step: PlaybookStepRun }> = ({ step }) => {
  const reason = stepFailureReason(step);
  if (!reason) return null;
  return (
    <div className={styles.failure} role="alert" {...{ 'data-testid': 'playbook-step-workspace-failure' }}>
      <p className={styles.failureTitle}>
        {step.status === 'failed_retryable' ? 'This step failed. You can retry it.' : 'This step failed.'}
      </p>
      <p className={styles.failureText}>{reason}</p>
    </div>
  );
};

export const PlaybookStepSummary: React.FC<PlaybookStepSummaryProps> = ({ step, suspension, report }) => {
  const output = step.outputInline;
  const outputText = stepOutputText(output);
  const results = RESULT_FIELDS
    .map(({ key, label }) => ({ key, label, value: readable(output?.[key]) }))
    .map((field) => (field.key === 'decidedBy' && field.value
      ? { ...field, value: step.people?.[field.value] ?? field.value }
      : field))
    .filter((field): field is { key: string; label: string; value: string } => field.value !== null);
  // Only a step that tells people something records who it told.
  const told = Array.isArray(output?.deliveries);
  const notice = told ? readable(step.inputInline?.body) : null;
  const noticeTitle = told ? readable(step.inputInline?.title) : null;
  const issueLinks = readable(output?.issueLinks);
  const reviewed = step.status === 'completed' && readable(output?.decision) && report ? report : null;

  return (
    <div className={styles.summary} {...{ 'data-testid': 'playbook-step-summary' }}>
      <PlaybookStepFailure step={step} />
      {suspension?.stepId === step.stepId ? <PlaybookSuspensionDetail suspension={suspension} /> : null}
      <dl className={styles.facts}>
        <div>
          <dt>Status</dt>
          <dd>{stepStatusLabel(step.status)}</dd>
        </div>
        {results.map((field) => (
          <div key={field.key}>
            <dt>{field.label}</dt>
            <dd>{field.value}</dd>
          </div>
        ))}
        <div>
          <dt>Started</dt>
          <dd>{step.startedAt ? absoluteTime(step.startedAt) : 'Not started'}</dd>
        </div>
        {step.completedAt ? (
          <div>
            <dt>Finished</dt>
            <dd>{absoluteTime(step.completedAt)}</dd>
          </div>
        ) : null}
      </dl>
      <PlaybookStepLinks output={output} />
      {noticeTitle || notice ? (
        <section className={styles.output} {...{ 'data-testid': 'playbook-step-notice' }}>
          {noticeTitle ? <h3 className={styles.sectionTitle}>{noticeTitle}</h3> : null}
          {notice ? <MarkdownWithMermaid content={notice} /> : null}
        </section>
      ) : null}
      {issueLinks ? (
        <section className={styles.output}>
          <h3 className={styles.sectionTitle}>Issues</h3>
          <MarkdownWithMermaid content={issueLinks} />
        </section>
      ) : null}
      {reviewed ? (
        <section className={styles.output} {...{ 'data-testid': 'playbook-step-reviewed' }}>
          <h3 className={styles.sectionTitle}>What was reviewed</h3>
          <MarkdownWithMermaid content={readableMarkdown(reviewed)} />
        </section>
      ) : null}
      <NotifyDeliveries output={output} people={step.people} />
      {outputText ? (
        <div className={styles.output}>
          <MarkdownWithMermaid content={outputText} />
        </div>
      ) : null}
    </div>
  );
};

export default PlaybookStepSummary;
