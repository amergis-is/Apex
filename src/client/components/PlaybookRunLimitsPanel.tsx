import React, { useState } from 'react';
import {
  PLAYBOOK_RUN_LIMIT_RANGES,
  type PlaybookRunLimits,
  type PlaybookRunLimitsView,
} from '../../shared/types/playbook';
import { usePlaybookRunLimits, useSavePlaybookRunLimits } from '../hooks/usePlaybookCanvas';
import styles from './PlaybookRunLimitsPanel.module.css';

type LimitKey = keyof PlaybookRunLimits;

const FIELDS: Array<{ key: LimitKey; label: string; help: string }> = [
  {
    key: 'maxActiveExecutionRuns',
    label: 'Active runs',
    help: 'Runs that hold a worker slot, including runs waiting on an AI step.',
  },
  {
    key: 'maxHumanWaitingRuns',
    label: 'Runs waiting on people',
    help: 'Runs parked on an approval, an interview, or an interactive step.',
  },
  {
    key: 'maxQueuedRuns',
    label: 'Queued starts',
    help: 'Starts accepted but not yet running. Above this, a new start is refused.',
  },
];

interface PlaybookRunLimitsPanelProps {
  project: string;
  canManage: boolean;
  'data-testid'?: string;
}

/** Project-wide concurrency limits for Playbook runs. Applies to every Playbook in the project. */
export const PlaybookRunLimitsPanel: React.FC<PlaybookRunLimitsPanelProps> = ({
  project,
  canManage,
  'data-testid': testId = 'playbook-run-limits',
}) => {
  const query = usePlaybookRunLimits(project);

  if (query.isPending) {
    return <p className={styles.note} role="status">Loading limits…</p>;
  }
  if (query.isError) {
    return <p className={styles.error} role="alert">{query.error.message}</p>;
  }

  return (
    <LimitsEditor
      project={project}
      canManage={canManage}
      testId={testId}
      view={query.data}
    />
  );
};

interface LimitsEditorProps {
  project: string;
  canManage: boolean;
  testId: string;
  view: PlaybookRunLimitsView;
}

function toText(limits: PlaybookRunLimits): Record<LimitKey, string> {
  return {
    maxActiveExecutionRuns: String(limits.maxActiveExecutionRuns),
    maxHumanWaitingRuns: String(limits.maxHumanWaitingRuns),
    maxQueuedRuns: String(limits.maxQueuedRuns),
  };
}

/** Returns the limits, or the first problem as a sentence for the author. */
function parse(values: Record<LimitKey, string>): PlaybookRunLimits | string {
  const limits = {} as PlaybookRunLimits;
  for (const field of FIELDS) {
    const text = values[field.key].trim();
    const { min, max } = PLAYBOOK_RUN_LIMIT_RANGES[field.key];
    const value = Number(text);
    if (text === '' || !Number.isInteger(value) || value < min || value > max) {
      return `${field.label} must be a whole number from ${min} to ${max}.`;
    }
    limits[field.key] = value;
  }
  return limits;
}

const LimitsEditor: React.FC<LimitsEditorProps> = ({ project, canManage, testId, view }) => {
  const save = useSavePlaybookRunLimits(project);
  const [values, setValues] = useState<Record<LimitKey, string>>(() => toText(view.limits));
  const [localError, setLocalError] = useState<string | null>(null);
  const message = localError ?? (save.isError ? save.error.message : null);

  function onSave(): void {
    const parsed = parse(values);
    if (typeof parsed === 'string') {
      setLocalError(parsed);
      return;
    }
    setLocalError(null);
    save.mutate(parsed, {
      onSuccess: (data) => setValues(toText(data.limits)),
    });
  }

  function updateValue(key: LimitKey, text: string): void {
    setLocalError(null);
    setValues((current) => ({ ...current, [key]: text }));
  }

  const { usage } = view;
  return (
    <section className={styles.panel} data-testid={testId}>
      <h3 className={styles.heading}>Concurrency limits</h3>
      <p className={styles.note}>These limits apply to every Playbook in this project.</p>
      <p className={styles.note} data-testid={`${testId}-usage`}>
        Running {usage.transitioning} · Waiting on AI {usage.aiParked} · Waiting on people {usage.humanParked} · Queued {usage.queued}
      </p>

      <ul className={styles.list}>
        {FIELDS.map((field) => (
          <li key={field.key} className={styles.row}>
            <label className={styles.label} htmlFor={`${testId}-${field.key}`}>{field.label}</label>
            <input
              id={`${testId}-${field.key}`}
              type="number"
              inputMode="numeric"
              step={1}
              min={PLAYBOOK_RUN_LIMIT_RANGES[field.key].min}
              max={PLAYBOOK_RUN_LIMIT_RANGES[field.key].max}
              className={styles.field}
              value={values[field.key]}
              disabled={!canManage}
              data-testid={`${testId}-${field.key}`}
              onChange={(event) => updateValue(field.key, event.target.value)}
            />
            <span className={styles.help}>
              Built-in: {view.defaults[field.key]}. {field.help}
            </span>
          </li>
        ))}
      </ul>

      {canManage ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primaryButton}
            onClick={onSave}
            disabled={save.isPending}
            data-testid={`${testId}-save`}
          >
            {save.isPending ? 'Saving…' : 'Save limits'}
          </button>
        </div>
      ) : null}

      {message ? (
        <p className={styles.error} role="alert" data-testid={`${testId}-error`}>{message}</p>
      ) : null}
    </section>
  );
};
