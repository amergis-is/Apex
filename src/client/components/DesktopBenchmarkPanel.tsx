import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { useDesktopModels, useDesktopWorkspace } from '../hooks/useDesktopHomeChat';
import {
  runDesktopChatBenchmark,
  type DesktopBenchmarkProgress,
  type DesktopBenchmarkResult,
} from '../utils/desktopChatBenchmark';
import { getDesktopHomeChatBridge } from '../utils/desktopHomeChatBridge';
import styles from './DesktopBenchmarkPanel.module.css';

interface DesktopBenchmarkPanelProps {
  onClose: () => void;
}

const DEFAULT_MODELS = ['composer-2.5', 'claude-haiku-5-5', 'claude-sonnet-5-5'];
const DEFAULT_PROMPTS = 'helo\nIn one sentence, what does this folder contain?';

function formatSeconds(ms: number | null): string {
  return ms === null ? '—' : `${(ms / 1000).toFixed(1)} s`;
}

function average(values: Array<number | null>): number | null {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length === 0) return null;
  return Math.round(nums.reduce((sum, v) => sum + v, 0) / nums.length);
}

interface ModelSummary {
  model: string;
  firstTurnToken: number | null;
  firstTurnDone: number | null;
  laterTurnToken: number | null;
  laterTurnDone: number | null;
  failures: number;
}

function summarize(results: DesktopBenchmarkResult[]): ModelSummary[] {
  const byModel = new Map<string, DesktopBenchmarkResult[]>();
  for (const r of results) {
    const list = byModel.get(r.model) ?? [];
    list.push(r);
    byModel.set(r.model, list);
  }
  return [...byModel.entries()].map(([model, rows]) => {
    const ok = rows.filter((r) => r.status === 'completed');
    const first = ok.filter((r) => r.turn === 1);
    const later = ok.filter((r) => r.turn > 1);
    return {
      model,
      firstTurnToken: average(first.map((r) => r.firstTokenMs)),
      firstTurnDone: average(first.map((r) => r.doneMs)),
      laterTurnToken: average(later.map((r) => r.firstTokenMs)),
      laterTurnDone: average(later.map((r) => r.doneMs)),
      failures: rows.length - ok.length,
    };
  });
}

function progressText(p: DesktopBenchmarkProgress): string {
  const prefix = `Model ${p.modelIndex + 1} of ${p.modelCount} (${p.model})`;
  if (p.step === 'restarting') return `${prefix}: restarting the agent worker…`;
  return `${prefix}: turn ${p.turn} of ${p.turnCount}…`;
}

export const DesktopBenchmarkPanel: React.FC<DesktopBenchmarkPanelProps> = ({ onClose }) => {
  const queryClient = useQueryClient();
  const { data: models, isLoading: modelsLoading, error: modelsError } = useDesktopModels(true);
  const { data: workspace } = useDesktopWorkspace();

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [modelFilter, setModelFilter] = useState('');
  const [promptText, setPromptText] = useState(DEFAULT_PROMPTS);
  const [restartBeforeEachModel, setRestartBeforeEachModel] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<DesktopBenchmarkProgress | null>(null);
  const [results, setResults] = useState<DesktopBenchmarkResult[]>([]);
  const [runError, setRunError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const handleClose = useCallback(() => {
    abortRef.current?.abort();
    onClose();
  }, [onClose]);
  const dialogRef = useDialogFocus<HTMLDivElement>(true, handleClose);

  useEffect(() => {
    if (!models || models.length === 0) return;
    setSelected((prev) => {
      if (prev.size > 0) return prev;
      const available = new Set(models.map((m) => m.id));
      return new Set(DEFAULT_MODELS.filter((id) => available.has(id)));
    });
  }, [models]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const visibleModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!models) return [];
    if (!q) return models;
    return models.filter(
      (m) => m.id.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q),
    );
  }, [models, modelFilter]);

  const prompts = useMemo(
    () => promptText.split(/\r?\n/).map((p) => p.trim()).filter(Boolean),
    [promptText],
  );
  const summaries = useMemo(() => summarize(results), [results]);
  const selectedModels = useMemo(
    () => (models ?? []).map((m) => m.id).filter((id) => selected.has(id)),
    [models, selected],
  );

  const toggleModel = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRun = async () => {
    const bridge = getDesktopHomeChatBridge();
    if (!bridge) {
      setRunError('The desktop bridge is not available.');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setRunError(null);
    setResults([]);
    setProgress(null);
    try {
      await runDesktopChatBenchmark(bridge, {
        models: selectedModels,
        prompts,
        restartBeforeEachModel,
        signal: controller.signal,
        onProgress: setProgress,
        onResult: (r) => setResults((prev) => [...prev, r]),
      });
    } catch (error) {
      setRunError(error instanceof Error ? error.message : 'Benchmark failed');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setRunning(false);
      setProgress(null);
      queryClient.invalidateQueries({ queryKey: ['chat-thread-list'] });
      queryClient.invalidateQueries({ queryKey: ['chat-threads'] });
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleCopy = () => {
    const payload = {
      workspaceDir: workspace?.workspaceDir ?? null,
      restartBeforeEachModel,
      ranAt: new Date().toISOString(),
      summaries,
      results,
    };
    navigator.clipboard
      .writeText(JSON.stringify(payload, null, 2))
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      })
      .catch(() => undefined);
  };

  const canRun = !running && selectedModels.length > 0 && prompts.length > 0;

  return createPortal(
    <div className={styles.overlay} {...{ 'data-testid': 'desktop-benchmark-overlay' }}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="desktop-benchmark-title"
        {...{ 'data-testid': 'desktop-benchmark-panel' }}
      >
        <header className={styles.header}>
          <h2 id="desktop-benchmark-title" className={styles.title}>
            Local agent benchmark
          </h2>
          <button
            type="button"
            className={styles.closeBtn}
            onClick={handleClose}
            aria-label="Close benchmark"
            {...{ 'data-testid': 'desktop-benchmark-close-btn' }}
          >
            ×
          </button>
        </header>

        <div className={styles.body}>
          <p className={styles.hint}>
            Each model runs the prompts in its own new chat, through the full app path. Times
            start when the app sends the message. The folder is{' '}
            <code>{workspace?.workspaceDir ?? '…'}</code>.
          </p>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <h3 className={styles.sectionTitle}>
                Models ({selectedModels.length} selected)
              </h3>
              <input
                type="search"
                className={styles.filterInput}
                placeholder="Filter models"
                value={modelFilter}
                onChange={(e) => setModelFilter(e.target.value)}
                disabled={running}
                {...{ 'data-testid': 'desktop-benchmark-model-filter' }}
              />
            </div>
            {modelsLoading && <p className={styles.hint}>Loading models…</p>}
            {modelsError && (
              <p className={styles.error}>
                Could not load models: {modelsError instanceof Error ? modelsError.message : 'error'}
              </p>
            )}
            <div className={styles.modelGrid} {...{ 'data-testid': 'desktop-benchmark-models' }}>
              {visibleModels.map((m) => (
                <label key={m.id} className={styles.modelOption}>
                  <input
                    type="checkbox"
                    checked={selected.has(m.id)}
                    onChange={() => toggleModel(m.id)}
                    disabled={running}
                  />
                  <span className={styles.modelName} title={m.id}>
                    {m.displayName}
                  </span>
                </label>
              ))}
            </div>
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Prompts (one per line; line 1 is the first turn)</h3>
            <textarea
              className={styles.prompts}
              value={promptText}
              onChange={(e) => setPromptText(e.target.value)}
              rows={3}
              disabled={running}
              {...{ 'data-testid': 'desktop-benchmark-prompts' }}
            />
            <label className={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={restartBeforeEachModel}
                onChange={(e) => setRestartBeforeEachModel(e.target.checked)}
                disabled={running}
                {...{ 'data-testid': 'desktop-benchmark-restart-toggle' }}
              />
              Restart the agent worker before each model. This times the first message after the
              app starts.
            </label>
          </section>

          <div className={styles.actions}>
            {running ? (
              <button
                type="button"
                className={styles.secondaryBtn}
                onClick={handleStop}
                {...{ 'data-testid': 'desktop-benchmark-stop-btn' }}
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => void handleRun()}
                disabled={!canRun}
                {...{ 'data-testid': 'desktop-benchmark-run-btn' }}
              >
                Run benchmark
              </button>
            )}
            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={handleCopy}
              disabled={results.length === 0}
              {...{ 'data-testid': 'desktop-benchmark-copy-btn' }}
            >
              {copied ? 'Copied' : 'Copy results'}
            </button>
            {progress && <span className={styles.progress}>{progressText(progress)}</span>}
          </div>
          {runError && <p className={styles.error}>{runError}</p>}

          {summaries.length > 0 && (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>Summary</h3>
              <table className={styles.table} {...{ 'data-testid': 'desktop-benchmark-summary' }}>
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Turn 1 first token</th>
                    <th>Turn 1 done</th>
                    <th>Later turns first token</th>
                    <th>Later turns done</th>
                    <th>Failed</th>
                  </tr>
                </thead>
                <tbody>
                  {summaries.map((s) => (
                    <tr key={s.model}>
                      <td>{s.model}</td>
                      <td>{formatSeconds(s.firstTurnToken)}</td>
                      <td>{formatSeconds(s.firstTurnDone)}</td>
                      <td>{formatSeconds(s.laterTurnToken)}</td>
                      <td>{formatSeconds(s.laterTurnDone)}</td>
                      <td>{s.failures}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {results.length > 0 && (
            <section className={styles.section}>
              <h3 className={styles.sectionTitle}>Every turn</h3>
              <table className={styles.table} {...{ 'data-testid': 'desktop-benchmark-results' }}>
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Turn</th>
                    <th>Fresh worker</th>
                    <th>Agent ready</th>
                    <th>First thinking</th>
                    <th>First token</th>
                    <th>Done</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((r, i) => (
                    <tr key={`${r.model}-${r.turn}-${i}`}>
                      <td>{r.model}</td>
                      <td title={r.prompt}>{r.turn}</td>
                      <td>{r.freshWorker ? 'Yes' : 'No'}</td>
                      <td>{formatSeconds(r.agentReadyMs)}</td>
                      <td>{formatSeconds(r.firstThinkingMs)}</td>
                      <td>{formatSeconds(r.firstTokenMs)}</td>
                      <td>{formatSeconds(r.doneMs)}</td>
                      <td
                        className={r.status === 'completed' ? styles.statusOk : styles.statusBad}
                        title={r.error}
                      >
                        {r.status}
                        {r.error ? `: ${r.error.slice(0, 60)}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
