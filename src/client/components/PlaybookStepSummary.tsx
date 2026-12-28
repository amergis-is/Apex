/** What a step without a chat, a decision or an agent did, in a few lines. */
import React from 'react';
import type { PlaybookStepRun, PlaybookSuspensionDetail as SuspensionDetail } from '../../shared/types/playbook';
import { MarkdownWithMermaid } from './MarkdownWithMermaid';
import { PlaybookSuspensionDetail } from './PlaybookSuspensionDetail';
import { NotifyDeliveries, stepFailureReason, stepOutputText } from './PlaybookStepDetailDrawer';
import { absoluteTime, stepStatusLabel } from './playbookStatusFormat';
import { stepMeta } from './playbookStepCatalog';
import styles from './PlaybookStepSummary.module.css';

interface PlaybookStepSummaryProps {
  step: PlaybookStepRun;
  suspension?: SuspensionDetail | null;
}

const RESULT_FIELDS: ReadonlyArray<{ key: string; label: string }> = [
  { key: 'decision', label: 'Decision' },
  { key: 'decidedBy', label: 'Decided by' },
  { key: 'note', label: 'Note' },
  { key: 'matched', label: 'Condition met' },
  { key: 'continuation', label: 'Next' },
  { key: 'outcome', label: 'Outcome' },
];

function readable(value: unknown): string | null {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string' || !value.trim()) return null;
  return value.trim();
}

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

export const PlaybookStepSummary: React.FC<PlaybookStepSummaryProps> = ({ step, suspension }) => {
  const meta = stepMeta(step.stepType);
  const output = step.outputInline;
  const outputText = stepOutputText(output);
  const results = RESULT_FIELDS
    .map(({ key, label }) => ({ key, label, value: readable(output?.[key]) }))
    .filter((field): field is { key: string; label: string; value: string } => field.value !== null);

  return (
    <div className={styles.summary} {...{ 'data-testid': 'playbook-step-summary' }}>
      {meta.description ? <p className={styles.description}>{meta.description}</p> : null}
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
      <NotifyDeliveries output={output} />
      {outputText ? (
        <div className={styles.output}>
          <MarkdownWithMermaid content={outputText} />
        </div>
      ) : null}
    </div>
  );
};

export default PlaybookStepSummary;
