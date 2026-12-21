/**
 * Shows a step's resolved input parameters alongside the `${...}` bindings from the graph node
 * config that produced them.
 */
import React from 'react';
import styles from './PlaybookStepInputsView.module.css';

const BINDING_RE = /\$\{[^}]+\}/g;

export interface ResolvedBindingRow {
  key: string;
  bindings: string[];
  resolved: unknown;
  hasResolved: boolean;
}

function extractBindings(value: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === 'string') {
      for (const match of v.match(BINDING_RE) ?? []) found.add(match);
    } else if (Array.isArray(v)) {
      for (const item of v) walk(item);
    } else if (v && typeof v === 'object') {
      for (const entry of Object.values(v as Record<string, unknown>)) walk(entry);
    }
  };
  walk(value);
  return [...found];
}

export function buildResolvedBindingRows(
  inputInline: Record<string, unknown> | null | undefined,
  stepConfig: Record<string, unknown> | null | undefined,
): ResolvedBindingRow[] {
  const resolvedMap = inputInline ?? {};
  const configMap = stepConfig ?? {};
  const keys = Array.from(new Set([...Object.keys(resolvedMap), ...Object.keys(configMap)]));
  return keys.map((key) => ({
    key,
    bindings: key in configMap ? extractBindings(configMap[key]) : [],
    resolved: resolvedMap[key],
    hasResolved: key in resolvedMap,
  }));
}

function formatValue(value: unknown): string {
  if (value === undefined) return '—';
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2);
}

interface PlaybookStepInputsViewProps {
  inputInline?: Record<string, unknown> | null;
  stepConfig?: Record<string, unknown> | null;
}

export const PlaybookStepInputsView: React.FC<PlaybookStepInputsViewProps> = ({
  inputInline,
  stepConfig,
}) => {
  const rows = buildResolvedBindingRows(inputInline, stepConfig);

  if (rows.length === 0) {
    return (
      <p className={styles.empty} {...{ 'data-testid': 'playbook-step-inputs-empty' }}>
        This step has no recorded inputs or bindings.
      </p>
    );
  }

  return (
    <div className={styles.root} {...{ 'data-testid': 'playbook-step-inputs-view' }}>
      <dl className={styles.list}>
        {rows.map((row) => (
          <div key={row.key} className={styles.row} {...{ 'data-testid': `playbook-step-input-${row.key}` }}>
            <dt className={styles.key}>
              <span className={styles.keyName}>{row.key}</span>
              {row.bindings.length > 0 ? (
                <span className={styles.bindings} aria-label="Bindings">
                  {row.bindings.map((expr) => (
                    <code key={expr} className={styles.bindingChip}>
                      {expr}
                    </code>
                  ))}
                </span>
              ) : null}
            </dt>
            <dd className={styles.value}>
              {row.hasResolved ? (
                <pre className={styles.code}>{formatValue(row.resolved)}</pre>
              ) : (
                <span className={styles.unresolved}>Not recorded in run input</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

export default PlaybookStepInputsView;
