import React, { useState } from 'react';
import { usePlaybookCostWarning, useSavePlaybookCostWarning } from '../hooks/usePlaybookCostWarning';
import styles from './PlaybookNotificationRulesPanel.module.css';

interface PlaybookCostWarningFieldProps {
  project: string;
  definitionId: string;
  canManage: boolean;
  'data-testid'?: string;
}

/** The cost at which Apex tells the person who started a run. It does not stop the run. */
export const PlaybookCostWarningField: React.FC<PlaybookCostWarningFieldProps> = ({
  project,
  definitionId,
  canManage,
  'data-testid': testId = 'playbook-cost-warning',
}) => {
  const query = usePlaybookCostWarning(project, definitionId);
  const save = useSavePlaybookCostWarning(project, definitionId);
  const [draft, setDraft] = useState<string | null>(null);

  const saved = query.data?.costWarningUsd ?? null;
  const text = draft ?? (saved === null ? '' : String(saved));
  const value = text.trim() === '' ? null : Number(text);
  const valid = value === null || (Number.isFinite(value) && value >= 0.01);
  const error = query.error ?? save.error;

  return (
    <section className={styles.panel} data-testid={testId}>
      <label className={styles.note} htmlFor={`${testId}-input`}>
        Tell the person who started a run when its recorded cost reaches this value in US dollars. The run
        continues. Blank sends no warning.
      </label>
      <div className={styles.actions}>
        <input
          id={`${testId}-input`}
          type="number"
          min="0.01"
          step="0.01"
          className={styles.field}
          placeholder="No warning"
          value={text}
          disabled={!canManage || !query.isSuccess}
          onChange={(event) => setDraft(event.target.value)}
          data-testid={`${testId}-input`}
        />
        {canManage ? (
          <button
            type="button"
            className={styles.primaryButton}
            disabled={!query.isSuccess || !valid || value === saved || save.isPending}
            onClick={() => save.mutate(value, { onSuccess: () => setDraft(null) })}
            data-testid={`${testId}-save`}
          >
            {save.isPending ? 'Saving…' : 'Save cost warning'}
          </button>
        ) : null}
      </div>
      {error ? (
        <p className={styles.error} role="alert" data-testid={`${testId}-error`}>{error.message}</p>
      ) : null}
    </section>
  );
};
