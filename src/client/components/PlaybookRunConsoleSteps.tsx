/**
 * The run page's step list: the steps that ran, then the steps that are certain to come next.
 * It collapses to a rail of numbered status icons, and the browser remembers that choice.
 */
import React, { useMemo, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { PlaybookGraph, PlaybookRunDetail, PlaybookStepRun } from '../../shared/types/playbook';
import { StatusIcon, duration } from './PlaybookStepDetailDrawer';
import { stepMeta } from './playbookStepCatalog';
import { stepStatusLabel } from './playbookStatusFormat';
import {
  groupTimelineSteps,
  personWaitLabel,
  upcomingSteps,
  type TimelineLoopGroupEntry,
} from './playbookRunConsoleModel';
import styles from './PlaybookRunConsoleSteps.module.css';

export const STEPS_COLLAPSED_STORAGE_KEY = 'apex-playbook-run-steps-collapsed';

const UNDECIDED_TEXT = 'The steps after this depend on the result.';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STEPS_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveCollapsed(collapsed: boolean): void {
  try {
    window.localStorage.setItem(STEPS_COLLAPSED_STORAGE_KEY, String(collapsed));
  } catch {
    // Storage can be blocked. The choice then lasts until the page closes.
  }
}

interface PlaybookRunConsoleStepsProps {
  run: PlaybookRunDetail;
  graph: PlaybookGraph;
  focusedStepId: string | null;
  now: number;
  onOpenStep: (stepRunId: string) => void;
}

export const PlaybookRunConsoleSteps: React.FC<PlaybookRunConsoleStepsProps> = ({
  run,
  graph,
  focusedStepId,
  now,
  onOpenStep,
}) => {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [selectedPassByGroup, setSelectedPassByGroup] = useState<Record<string, number>>({});
  const entries = useMemo(() => groupTimelineSteps(run.steps), [run.steps]);
  const upcoming = useMemo(() => upcomingSteps(run, graph), [run, graph]);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    saveCollapsed(next);
  };

  const renderStep = (step: PlaybookStepRun, index: number, passNumber?: number) => {
    const title = step.title ?? stepMeta(step.stepType).title;
    const waiting = personWaitLabel(run, step);
    const elapsed = step.startedAt ? duration(step.startedAt, step.completedAt, now) : '';
    const status = waiting ?? stepStatusLabel(step.status);
    const summary = [
      `Step ${index}: ${title}`,
      passNumber ? `Pass ${passNumber}` : '',
      status,
      elapsed,
    ].filter(Boolean).join(' · ');
    return (
      <li key={step.id} className={styles.item}>
        <button
          type="button"
          className={styles.step}
          data-status={step.status}
          data-waiting={waiting ? 'true' : undefined}
          aria-current={focusedStepId === step.id ? 'step' : undefined}
          aria-label={collapsed ? summary : undefined}
          title={collapsed ? summary : undefined}
          onClick={() => onOpenStep(step.id)}
          {...{ 'data-testid': 'playbook-run-console-step' }}
        >
          <span className={styles.index}>
            {index}
            {collapsed ? (
              <span className={styles.indexStatus}>
                <StatusIcon status={step.status} size={12} />
              </span>
            ) : null}
          </span>
          {collapsed ? null : (
            <span className={styles.text}>
              <span className={styles.title}>{title}</span>
              <span className={styles.meta}>
                <StatusIcon status={step.status} size={12} />
                <span className={waiting ? styles.waiting : undefined}>{status}</span>
                {elapsed ? <span>{elapsed}</span> : null}
              </span>
            </span>
          )}
        </button>
      </li>
    );
  };

  const renderLoop = (entry: TimelineLoopGroupEntry) => {
    const passWith = (matches: (step: PlaybookStepRun) => boolean) =>
      entry.passes.find((pass) => pass.steps.some((item) => matches(item.step)))?.passNumber;
    const waitingPass = passWith((step) => personWaitLabel(run, step) !== null);
    const focusedPass = passWith((step) => step.id === focusedStepId);
    const lastPass = entry.passes[entry.passes.length - 1]?.passNumber;
    // The rail has no pass buttons, so it always shows the pass that needs someone.
    const activeNumber = collapsed
      ? waitingPass ?? focusedPass ?? lastPass
      : selectedPassByGroup[entry.key] ?? focusedPass ?? lastPass;
    const active = entry.passes.find((pass) => pass.passNumber === activeNumber) ?? entry.passes[0];

    return (
      <li
        key={entry.key}
        className={styles.loop}
        {...{ 'data-testid': 'playbook-run-console-loop-group' }}
      >
        {collapsed ? null : (
          <div className={styles.passBar} role="group" aria-label="Loop passes">
            {entry.passes.map((pass) => (
              <button
                key={pass.passNumber}
                type="button"
                className={styles.pass}
                aria-pressed={pass.passNumber === active?.passNumber}
                data-waiting={pass.passNumber === waitingPass ? 'true' : undefined}
                onClick={() =>
                  setSelectedPassByGroup((prev) => ({ ...prev, [entry.key]: pass.passNumber }))
                }
                {...{ 'data-testid': `playbook-run-console-loop-pass-${pass.passNumber}` }}
              >
                Pass {pass.passNumber}
              </button>
            ))}
          </div>
        )}
        <ol className={styles.loopSteps}>
          {(active?.steps ?? []).map(({ step, index }) => renderStep(step, index, active?.passNumber))}
        </ol>
      </li>
    );
  };

  const toggleLabel = collapsed ? 'Expand the step list' : 'Collapse the step list';
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;

  return (
    <nav
      className={styles.pane}
      aria-label="Run steps"
      data-collapsed={collapsed ? 'true' : undefined}
      data-single={run.steps.length <= 1 ? 'true' : undefined}
      {...{ 'data-testid': 'playbook-run-console-steps' }}
    >
      <div className={styles.header}>
        {collapsed ? null : <span>Steps</span>}
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={!collapsed}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={toggleCollapsed}
          {...{ 'data-testid': 'playbook-run-console-steps-toggle' }}
        >
          <ToggleIcon size={16} aria-hidden />
        </button>
      </div>
      <ol className={styles.list}>
        {run.steps.length === 0 && !collapsed ? (
          <li className={styles.note}>This run has no steps yet.</li>
        ) : null}
        {entries.map((entry) =>
          entry.kind === 'single' ? renderStep(entry.step, entry.index) : renderLoop(entry),
        )}
        {upcoming.nodes.map((node, offset) => {
          const index = run.steps.length + offset + 1;
          const title = node.title?.trim() || stepMeta(node.stepType).title;
          const summary = `Step ${index}: ${title} · Not started`;
          return (
            <li
              key={`upcoming-${node.id}`}
              className={`${styles.item} ${styles.upcoming}`}
              title={collapsed ? summary : undefined}
              {...{ 'data-testid': 'playbook-run-console-upcoming' }}
            >
              <span className={styles.index} aria-hidden={collapsed || undefined}>{index}</span>
              {collapsed ? (
                <span className={styles.srOnly}>{summary}</span>
              ) : (
                <span className={styles.text}>
                  <span className={styles.title}>{title}</span>
                  <span className={styles.meta}>Not started</span>
                </span>
              )}
            </li>
          );
        })}
        {upcoming.undecided && !collapsed ? (
          <li className={styles.note} {...{ 'data-testid': 'playbook-run-console-undecided' }}>
            {UNDECIDED_TEXT}
          </li>
        ) : null}
      </ol>
    </nav>
  );
};

export default PlaybookRunConsoleSteps;
