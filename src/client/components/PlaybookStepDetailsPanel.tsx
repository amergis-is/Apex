/** The technical detail of a step, opened on request: its log, its inputs and bindings, its output. */
import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { PlaybookStepRun, PlaybookSuspensionDetail } from '../../shared/types/playbook';
import { StepDetails, StepLog } from './PlaybookStepDetailDrawer';
import { PlaybookStepInputsView } from './PlaybookStepInputsView';
import styles from './PlaybookStepDetailsPanel.module.css';

type DetailsTab = 'log' | 'inputs' | 'details';

const TABS: ReadonlyArray<{ value: DetailsTab; label: string }> = [
  { value: 'log', label: 'Log' },
  { value: 'inputs', label: 'Inputs & bindings' },
  { value: 'details', label: 'Input and output' },
];

interface PlaybookStepDetailsPanelProps {
  id: string;
  project: string;
  runId: string;
  step: PlaybookStepRun;
  suspension?: PlaybookSuspensionDetail | null;
  stepConfig?: Record<string, unknown> | null;
  /** The tab to open on. A step whose log is already the main content opens on its inputs. */
  initialTab?: DetailsTab;
  onClose: () => void;
}

export const PlaybookStepDetailsPanel: React.FC<PlaybookStepDetailsPanelProps> = ({
  id,
  project,
  runId,
  step,
  suspension,
  stepConfig = null,
  initialTab = 'log',
  onClose,
}) => {
  // data-testid-exempt — TypeScript useState<DetailsTab> generic, not JSX
  const [tab, setTab] = useState<DetailsTab>(initialTab);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<Partial<Record<DetailsTab, HTMLButtonElement | null>>>({});

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // Behind the map this panel is inert, and the key is not for it.
      if (panelRef.current?.closest('[inert]')) return;
      onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  const moveTab = (event: React.KeyboardEvent, index: number) => {
    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!offset) return;
    event.preventDefault();
    const next = TABS[(index + offset + TABS.length) % TABS.length].value;
    setTab(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <aside ref={panelRef} id={id} className={styles.panel} aria-label="Step details" {...{ 'data-testid': 'playbook-step-details' }}>
      <div className={styles.header}>
        <div className={styles.tabs} role="tablist" aria-label="Step detail">
          {TABS.map(({ value, label }, index) => (
            <button
              key={value}
              ref={(node) => { tabRefs.current[value] = node; }}
              type="button"
              role="tab"
              id={`${id}-tab-${value}`}
              aria-selected={tab === value}
              aria-controls={`${id}-body`}
              tabIndex={tab === value ? 0 : -1}
              className={`${styles.tab} ${tab === value ? styles.tabActive : ''}`}
              onClick={() => setTab(value)}
              onKeyDown={(event) => moveTab(event, index)}
              {...{ 'data-testid': `playbook-live-step-panel-tab-${value}` }}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          ref={closeRef}
          type="button"
          className={styles.close}
          onClick={onClose}
          aria-label="Close step details"
          title="Close (Esc)"
          {...{ 'data-testid': 'playbook-step-details-close' }}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      <div id={`${id}-body`} className={styles.body} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`}>
        {tab === 'log' ? (
          <StepLog project={project} runId={runId} step={step} suspension={suspension} />
        ) : tab === 'inputs' ? (
          <PlaybookStepInputsView inputInline={step.inputInline} stepConfig={stepConfig} />
        ) : (
          <StepDetails project={project} runId={runId} step={step} suspension={suspension} />
        )}
      </div>
    </aside>
  );
};

export default PlaybookStepDetailsPanel;
