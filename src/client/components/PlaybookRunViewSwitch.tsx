/** The Workspace / Map switch on the run page. Both views show the same run. */
import React, { useRef } from 'react';
import { Map as MapIcon, MessagesSquare, type LucideIcon } from 'lucide-react';
import {
  RUN_VIEWS,
  runViewPanelId,
  runViewTabId,
  type PlaybookRunView,
} from './playbookRunConsoleModel';
import styles from './PlaybookRunViewSwitch.module.css';

const VIEW_META: Record<PlaybookRunView, { label: string; icon: LucideIcon; testId: string }> = {
  workspace: {
    label: 'Workspace',
    icon: MessagesSquare,
    testId: 'playbook-run-console-workspace-toggle',
  },
  map: { label: 'Map', icon: MapIcon, testId: 'playbook-run-console-map-toggle' },
};

interface PlaybookRunViewSwitchProps {
  view: PlaybookRunView;
  onChange: (view: PlaybookRunView) => void;
}

/** WAI-ARIA tabs with automatic activation: an arrow key moves the focus and shows that view. */
export const PlaybookRunViewSwitch: React.FC<PlaybookRunViewSwitchProps> = ({ view, onChange }) => {
  const refs = useRef<Partial<Record<PlaybookRunView, HTMLButtonElement | null>>>({});

  const activate = (index: number) => {
    const next = RUN_VIEWS[(index + RUN_VIEWS.length) % RUN_VIEWS.length];
    refs.current[next]?.focus();
    if (next !== view) onChange(next);
  };

  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    const target = {
      ArrowRight: index + 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: RUN_VIEWS.length - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    activate(target);
  };

  return (
    <div
      className={styles.switch}
      role="tablist"
      aria-label="Run view"
      {...{ 'data-testid': 'playbook-run-console-view-switch' }}
    >
      {RUN_VIEWS.map((key, index) => {
        const { label, icon: Icon, testId } = VIEW_META[key];
        const selected = key === view;
        return (
          <button
            key={key}
            ref={(element) => {
              refs.current[key] = element;
            }}
            type="button"
            role="tab"
            id={runViewTabId(key)}
            aria-selected={selected}
            aria-controls={runViewPanelId(key)}
            tabIndex={selected ? 0 : -1}
            className={styles.option}
            onClick={() => {
              if (!selected) onChange(key);
            }}
            onKeyDown={(event) => onKeyDown(event, index)}
            {...{ 'data-testid': testId }}
          >
            <Icon size={14} aria-hidden />
            {label}
          </button>
        );
      })}
    </div>
  );
};

export default PlaybookRunViewSwitch;
