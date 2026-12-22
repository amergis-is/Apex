import React, { useEffect, useRef, useState } from 'react';
import type { DecisionPreview } from '../../../shared/types/intakeDecisionPreview';
import { decisionSourceText, savedDecision } from '../../../shared/utils/intakeDecision';
import type { AdminRequestView } from '../../hooks/useProductRequestAdmin';
import { postJson } from '../../hooks/useProductRequests';
import { decisionOpenUi, ownershipCost } from './decisionOpenUi';
import { DeliveryPlanning } from './DeliveryPlanning';
import { RequirementsRoadmap, requirementsRoadmap } from './RequirementsRoadmap';
import styles from './DecisionStudio.module.css';

const assets = '/api/product-requests/admin/canvas-assets';
// The iframe isolates OpenUI's global styles and React runtime. No request data goes into HTML.
const shell = `<!doctype html><html lang="en"><head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<link rel="stylesheet" href="${assets}/openui-styles.css">
<style>
html,body{margin:0;height:auto;min-height:0;overflow:hidden}
body{font:16px/1.5 system-ui;color:#182332}
main{display:flow-root;overflow-x:auto;overflow-wrap:anywhere}
a{pointer-events:none}
</style>
<script src="${assets}/openui-bundle.min.js"></script></head><body><main></main></body></html>`;

interface OpenUiRuntime {
  React: typeof React;
  createRoot: (element: HTMLElement) => {
    render: (view: React.ReactElement) => void;
    unmount: () => void;
  };
  Renderer: React.ComponentType<{ response: string; library: unknown }>;
  openuiChatLibrary: unknown;
}

// Let the review page own vertical scrolling. An inner scrollbar changes the
// width of the charts and can cause the measured height to alternate forever.
export function observeCanvasHeight(iframe: HTMLIFrameElement, main: HTMLElement) {
  let pending = 0;
  let applied = 0;
  const observer = new ResizeObserver(([entry]) => {
    cancelAnimationFrame(pending);
    const height = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
    // Ignore transient empty renders and rounding changes within the bottom padding.
    if (!height || Math.abs(height - applied) <= 2) return;
    pending = requestAnimationFrame(() => {
      applied = height;
      iframe.style.height = `${height + 8}px`;
    });
  });
  observer.observe(main, { box: 'border-box' });
  return () => {
    observer.disconnect();
    cancelAnimationFrame(pending);
  };
}

function OpenUiDocument({
  response,
  onFailure,
}: {
  response: string;
  onFailure: () => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const render = useRef<((text: string) => void) | null>(null);
  const [ready, setReady] = useState<{
    runtime: OpenUiRuntime;
    main: HTMLElement;
  }>();
  useEffect(() => {
    const iframe = frame.current;
    if (!iframe || !ready) return;
    const { runtime, main } = ready;
    const root = runtime.createRoot(main);
    const stopSizing = observeCanvasHeight(iframe, main);
    render.current = (text) =>
      root.render(
        runtime.React.createElement(runtime.Renderer, {
          library: runtime.openuiChatLibrary,
          response: text,
        })
      );
    const timer = window.setTimeout(() => {
      if (!main.textContent?.trim()) onFailure();
    }, 6000);
    return () => {
      render.current = null;
      window.clearTimeout(timer);
      stopSizing();
      queueMicrotask(() => root.unmount());
    };
  }, [ready, onFailure]);
  useEffect(() => {
    if (ready) render.current?.(response);
  }, [ready, response]);
  return (
    <iframe
      ref={frame}
      title="Interactive decision brief"
      className={styles.frame}
      srcDoc={shell}
      onLoad={({ currentTarget }) => {
        const win = currentTarget.contentWindow as
          | (Window & { __OpenUI?: OpenUiRuntime })
          | null;
        if (win?.location.href === 'about:blank') return;
        const main = win?.document.querySelector('main');
        if (win?.__OpenUI && main) setReady({ runtime: win.__OpenUI, main });
        else onFailure();
      }}
    />
  );
}

type CanvasResult = DecisionPreview & {
  id: string;
  assumptions: string;
  publicQuery: string;
};

/** `blocked` means the canvas cannot become a requester proposal until the open decision is resolved. */
export type Scenario = { id: string; blocked: boolean } | null;
const UNSENDABLE_PATHS = ['Defer', 'Review', 'Decline'];

export function DecisionStudio({
  data,
  completedTurns,
  onSources,
  onScenario,
  children,
}: {
  data: AdminRequestView;
  completedTurns: number;
  onSources: () => void;
  onScenario: (scenario: Scenario | undefined) => void;
  children: React.ReactNode;
}) {
  const [comparison, setScenario] = useState<CanvasResult | null>();
  const [showSaved, setShowSaved] = useState(false);
  const scenario = showSaved ? null : comparison;
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const [years, setYears] = useState<1 | 3>(1);
  const [query, setQuery] = useState('');
  const [assumptions, setAssumptions] = useState('');
  const [failed, setFailed] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const rendererFailed = React.useCallback(() => setFailed(true), []);
  const { id } = data;
  const evaluationId = data.evaluationRuns[0]?.id ?? null;
  const revision = data.draft?.revision ?? 0;
  const lastTurn = useRef(completedTurns);
  const request = useRef<symbol | null>(null);
  const latest = data.evaluationRuns[0];
  const draft = latest?.status === 'clarification_needed' && data.draft?.fromAi ? null : data.draft?.content;
  const draftRun = draft && data.draft?.sourceEvaluationRunId
    ? data.evaluationRuns.find((run) => run.id === data.draft?.sourceEvaluationRunId)
    : undefined;
  const savedRun = draftRun ?? latest;
  const saved = React.useMemo(() => savedDecision({
    draft,
    evaluation: savedRun?.result?.evaluation,
    files: savedRun?.fileContext ?? [],
    fileTextApproved: !!data.fileTextApproved,
  }), [draft, savedRun, data.fileTextApproved]);
  const current = scenario ?? saved;
  const doc = current?.document;
  // Passage IDs start at P1 for each attempt. Do not match edited draft prose against another run.
  const proseSources = scenario || !draft || draftRun ? current?.sources ?? [] : [];
  const prose = decisionSourceText(proseSources);
  const findingText = decisionSourceText(current?.sources ?? []);
  const dependency = !scenario && draft?.dependencies.find((item) => item.trim());
  const winner = doc?.options[0];
  const delivery = winner && !['Review', 'Decline', 'Defer'].includes(winner.path);
  const cost = winner && ownershipCost(winner, years);
  const approved = data.fileTextApproved && data.attachments.length > 0;
  const roadmapRun = draft?.delivery?.coverage?.length
    ? savedRun : latest?.result?.evaluation ? latest : savedRun;
  const roadmap = requirementsRoadmap(data, roadmapRun, draft);
  const workbookScores = approved ? (savedRun?.fileContext ?? []).flatMap((file) =>
    file.status === 'included' && data.attachments.some(({ id: attachmentId }) => attachmentId === file.attachmentId)
      ? (file.scores ?? []).map((score) => ({ file, score })) : [],
  ) : [];
  const costText = cost
    ? `${cost.currency} ${cost.min.toLocaleString()}${cost.max !== cost.min ? `–${cost.max.toLocaleString()}` : ''}`
    : 'Not priced';
  const load = React.useCallback(
    async (
      mode: 'open' | 'turn' | 'research',
      terms?: { publicQuery: string; assumptions: string }
    ) => {
      const sequence = Symbol();
      request.current = sequence;
      setPending(true);
      setError('');
      try {
        const result = await postJson<CanvasResult | null>(
          `/api/product-requests/admin/${id}/canvas`,
          {
            revision,
            evaluationId,
            cachedOnly: mode !== 'research',
            update: mode === 'research',
            ...terms,
          }
        );
        if (sequence !== request.current) return;
        setScenario(result?.document ? result : null);
        if (mode !== 'open') setShowSaved(false);
        if (mode !== 'turn') {
          setQuery(result?.publicQuery ?? '');
          setAssumptions(result?.assumptions ?? '');
        }
      } catch (err) {
        if (sequence === request.current)
          setError(
            err instanceof Error ? err.message : 'Could not load the canvas.'
          );
      } finally {
        if (sequence === request.current) setPending(false);
      }
    },
    [id, revision, evaluationId]
  );

  useEffect(() => {
    if (pending || (failed && scenario)) onScenario(undefined);
    else onScenario(scenario ? { id: scenario.id, blocked: UNSENDABLE_PATHS.includes(scenario.document.options[0]?.path ?? '') } : null);
    return () => onScenario(undefined);
  }, [scenario, pending, failed, onScenario]);

  useEffect(() => {
    void load('open');
    return () => {
      request.current = null;
    };
  }, [load]);

  useEffect(() => {
    if (lastTurn.current === completedTurns || pending) return;
    lastTurn.current = completedTurns;
    void load('turn');
  }, [completedTurns, pending, load]);

  return (
    <section
      className={styles.studio}
      aria-label="Solution consultant"
      data-testid="decision-studio"
    >
      <div className={styles.controls}>
        <div className={styles.bar}>
          <div>
            <span className={styles.label}>Private decision canvas</span>
            <h2>{data.title}</h2>
          </div>
          <button
            type="button"
            className={styles.link}
            onClick={onSources}
            data-testid="decision-studio-sources-btn"
          >
            {approved
              ? 'Intake + approved files'
              : 'Intake only · Review sources'}{' '}
            ↗
          </button>
        </div>
        <div className={styles.bar}>
          <span className={styles.meta}>
            {scenario && (revision ? 'Private comparison · ' : 'Updated proposal · ')}
            Ask Apex to refine this recommendation. Review the requester copy before sending.
            {scenario && ' Saved privately for this review.'}
          </span>
          {comparison && draft && (
            <button
              className={styles.link}
              type="button"
              disabled={pending}
              onClick={() => setShowSaved(!showSaved)}
              data-testid="decision-studio-toggle-saved-btn"
            >
              {showSaved ? 'View private comparison' : 'Return to saved draft'}
            </button>
          )}
        </div>
        <details className={styles.research}>
          <summary>Comparison assumptions and public research</summary>
          <p>
            Only the search terms go to public search engines. The AI sees
            comparison assumptions. Enter internal rates under Hosting and operations.
          </p>
          <div className={styles.actions}>
            <input
              disabled={pending}
              maxLength={600}
              aria-label="Planning assumptions"
              value={assumptions}
              onChange={(e) => setAssumptions(e.target.value)}
              placeholder="Example: 50 users, 10,000 documents per year"
              data-testid="decision-studio-assumptions-input"
            />
            <input
              disabled={pending}
              maxLength={200}
              aria-label="Public search terms"
              placeholder="Product, licensing or capability to check"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="decision-studio-search-input"
            />
            <button
              className={styles.primary}
              type="button"
              disabled={pending}
              data-testid="decision-studio-research-btn"
              onClick={() =>
                void load('research', {
                  publicQuery: query.trim(),
                  assumptions: assumptions.trim(),
                })
              }
            >
              {query.trim() ? 'Search and compare' : 'Apply assumptions'}
            </button>
          </div>
        </details>
        {(error || failed) && (
          <p className={styles.error} role="alert">
            {failed
              ? 'The interactive view could not load. The saved review is available below.'
              : error}{' '}
            <button
              type="button"
              data-testid="decision-studio-retry-btn"
              onClick={() => {
                setFailed(false);
                void load('open');
              }}
            >
              Retry
            </button>
          </p>
        )}
        {pending && (
          <p role="status">
            {scenario === undefined ? 'Opening your decision canvas…' : 'Updating your decision canvas…'}
          </p>
        )}
      </div>
      {pending && scenario === undefined ? null : doc && current && winner ? (
        <>
          <article className={styles.paper}>
            <div className={styles.bar}>
              <span className={styles.label}>
                {winner.path === 'Review' ? 'Needs clarification' : `Recommended · ${winner.path}`}
              </span>
              {delivery && <div
                role="group"
                className={styles.period}
                aria-label="Ownership period"
              >
                {([1, 3] as const).map((period) => (
                  <button
                    type="button"
                    key={period}
                    aria-pressed={years === period}
                    onClick={() => setYears(period)}
                    data-testid={`decision-studio-period-${period}`}
                  >
                    {period === 1 ? 'First year' : '3 years'}
                  </button>
                ))}
              </div>}
            </div>
            <h2 aria-live="polite">{prose(doc.recommendation)}</h2>
            <p>{prose(doc.reason)}</p>
            <section aria-labelledby="decision-next-step" data-testid="decision-next-action">
              <h3 id="decision-next-step">What to do next</h3>
              <p>{doc.action.trim() ? prose(doc.action) : 'Confirm the next step before sharing the proposal.'}</p>
              {doc.owner.trim() && <p><strong>Owner:</strong> {prose(doc.owner)}</p>}
              {doc.success.trim() && <p><strong>Success:</strong> {prose(doc.success)}</p>}
              {doc.changeIf.trim() && <p><strong>What could change this decision:</strong> {prose(doc.changeIf)}</p>}
              {dependency && <p><strong>Dependency to confirm:</strong> {prose(dependency)}</p>}
            </section>
            {delivery && <dl className={styles.metrics}>
              <div>
                <dt>{years}-year cost</dt>
                <dd>{costText}</dd>
              </div>
              <div>
                <dt>{!scenario && draft ? 'Estimated delivery' : 'First value'}</dt>
                <dd>{winner.time?.trim() ? prose(winner.time) : 'Not yet estimated'}</dd>
              </div>
            </dl>}
            {!scenario && draft?.recommendation === 'build' && !draft.delivery && (
              <p className={styles.warning}>
                This draft has no effort breakdown. Select <strong>Build delivery plan</strong> in Ask Apex to add one using the current draft and approved sources.
              </p>
            )}
            {current.warnings.map((warning) => (
              <p key={warning} className={styles.warning} role="status">
                {warning}
              </p>
            ))}
            <RequirementsRoadmap groups={roadmap} />
            <details className={styles.source} data-testid="decision-evidence">
              <summary>Review evidence ({current.sources.length})</summary>
              <p>{current.files.length ? `Included: ${current.files.join(', ')}` : 'No attachment text used.'}</p>
              {current.sources.map((source, i) => (
                <details key={`${source.id}-${i}`} className={styles.source}>
                  <summary>{source.label}</summary>
                  {doc.citations[i]?.id === source.id && (
                    <p>{findingText(doc.citations[i].finding)}</p>
                  )}
                  {source.url && (
                    <a href={source.url} target="_blank" rel="noopener noreferrer" data-testid={`decision-studio-source-link-${i}`}>
                      Open source ↗
                    </a>
                  )}
                  <blockquote>{source.excerpt}</blockquote>
                </details>
              ))}
              {workbookScores.length > 0 && (
                <details className={styles.source} data-testid="decision-workbook-scores">
                  <summary>Scores from submitted workbooks</summary>
                  <p>These scores describe the workbook’s rated rows. They do not rank the options in this proposal.</p>
                  <ul>
                    {workbookScores.map(({ file, score }, i) => (
                      <li key={`${file.attachmentId}-${score.sheet}-${i}`}>
                        {file.fileName} · {score.sheet} · {score.label}: {score.percent}% ({score.earned}/{score.possible} weighted points; {score.rows} {score.rows === 1 ? 'rated row' : 'rated rows'})
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </details>
            <details className={styles.source} data-testid="decision-analysis" onToggle={(event) => {
              setAnalysisOpen(event.currentTarget.open);
            }}>
              <summary>View options, estimates, and delivery details</summary>
              <p>Estimates are for planning, not quotes. Open the tradeoffs for the estimate basis or missing inputs.</p>
              {!scenario && draft?.delivery && data.draft && (
                <DeliveryPlanning key={revision} data={data} draft={data.draft} plan={draft.delivery} />
              )}
              {analysisOpen && !failed && <OpenUiDocument
                response={decisionOpenUi(doc, years, scenario ? null : draft, {
                  sources: proseSources, showSummary: false, showRequirements: roadmap.length === 0,
                })}
                onFailure={rendererFailed}
              />}
            </details>
          </article>
          <details className={styles.research} open={failed || undefined}>
            <summary>
              {revision
                ? `Saved proposal · revision ${revision}`
                : 'Assessment details'}
            </summary>
            {children}
          </details>
        </>
      ) : (
        children
      )}
    </section>
  );
}
