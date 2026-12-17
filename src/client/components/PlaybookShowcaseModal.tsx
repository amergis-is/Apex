import React, { useState } from 'react';
import { Check, Copy, Sparkles, X } from 'lucide-react';
import {
  PLAYBOOK_SHOWCASE_MODULES,
  PLAYBOOK_SHOWCASE_MODULE_LABELS,
  type PlaybookShowcaseModule,
} from '../../shared/types/playbookShowcase';
import { usePlaybookShowcase } from '../hooks/usePlaybookShowcase';
import styles from './PlaybookShowcaseModal.module.css';

interface PlaybookShowcaseModalProps {
  open: boolean;
  initialModule?: PlaybookShowcaseModule;
  onClose: () => void;
  onInstallTemplate?: (templateKey: string) => void;
  canAuthor?: boolean;
}

export const PlaybookShowcaseModal: React.FC<PlaybookShowcaseModalProps> = ({
  open,
  initialModule,
  onClose,
  onInstallTemplate,
  canAuthor = false,
}) => {
  const [selectedModule, setSelectedModule] = useState<PlaybookShowcaseModule | undefined>(
    initialModule,
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const showcase = usePlaybookShowcase({ module: selectedModule, enabled: open });

  if (!open) return null;

  const handleCopyShareLink = (templateKey: string) => {
    const url = `${window.location.origin}/playbooks?template=${encodeURIComponent(templateKey)}`;
    void navigator.clipboard?.writeText(url);
    setCopiedKey(templateKey);
    window.setTimeout(() => setCopiedKey(null), 2000);
  };

  return (
    <div
      className={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-label="Cross-team Playbook showcase"
      {...{ 'data-testid': 'playbook-showcase-modal' }}
    >
      <div className={styles.dialog}>
        <header className={styles.header}>
          <div className={styles.titleRow}>
            <Sparkles size={18} aria-hidden="true" />
            <h2 className={styles.title}>How teams use Playbooks</h2>
          </div>
          <button
            type="button"
            className={styles.closeButton}
            onClick={onClose}
            aria-label="Close showcase"
            {...{ 'data-testid': 'playbook-showcase-close' }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>

        <div className={styles.filters} role="group" aria-label="Filter by module">
          <button
            type="button"
            className={`${styles.filterPill} ${!selectedModule ? styles.filterPillActive : ''}`}
            onClick={() => setSelectedModule(undefined)}
            {...{ 'data-testid': 'playbook-showcase-filter-all' }}
          >
            All modules
          </button>
          {PLAYBOOK_SHOWCASE_MODULES.map((mod) => (
            <button
              key={mod}
              type="button"
              className={`${styles.filterPill} ${selectedModule === mod ? styles.filterPillActive : ''}`}
              onClick={() => setSelectedModule(mod)}
              {...{ 'data-testid': `playbook-showcase-filter-${mod}` }}
            >
              {PLAYBOOK_SHOWCASE_MODULE_LABELS[mod]}
            </button>
          ))}
        </div>

        <div className={styles.body}>
          {showcase.isPending ? (
            <p className={styles.status}>Loading shared Playbooks…</p>
          ) : showcase.isError ? (
            <p className={styles.status}>Could not load the Playbook showcase right now.</p>
          ) : (showcase.data?.length ?? 0) === 0 ? (
            <p className={styles.status} {...{ 'data-testid': 'playbook-showcase-empty' }}>
              No shared Playbooks match this module yet.
            </p>
          ) : (
            <ul className={styles.grid}>
              {showcase.data!.map((item) => (
                <li
                  key={item.templateKey}
                  className={styles.card}
                  {...{ 'data-testid': `playbook-showcase-card-${item.templateKey}` }}
                >
                  <div className={styles.cardHeader}>
                    <h3 className={styles.cardTitle}>{item.name}</h3>
                    <span className={styles.stepCount}>{item.stepCount} steps</span>
                  </div>
                  {item.tagline ? <p className={styles.tagline}>{item.tagline}</p> : null}
                  <div className={styles.chips}>
                    {item.capabilityChips.map((chip) => (
                      <span key={chip} className={styles.chip}>
                        {chip}
                      </span>
                    ))}
                  </div>
                  <p className={styles.metrics}>
                    Used by {item.projectsUsingCount} {item.projectsUsingCount === 1 ? 'team' : 'teams'}
                    {' · '}
                    {item.runsLast30Days} runs in 30d
                    {item.successRate30d !== null ? ` · ${item.successRate30d}% success` : ''}
                  </p>
                  <div className={styles.actions}>
                    {canAuthor && onInstallTemplate ? (
                      <button
                        type="button"
                        className={styles.primaryButton}
                        onClick={() => onInstallTemplate(item.templateKey)}
                        {...{ 'data-testid': `playbook-showcase-install-${item.templateKey}` }}
                      >
                        Install template to Draft
                      </button>
                    ) : (
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        onClick={() => handleCopyShareLink(item.templateKey)}
                        {...{ 'data-testid': `playbook-showcase-share-${item.templateKey}` }}
                      >
                        {copiedKey === item.templateKey ? (
                          <>
                            <Check size={14} aria-hidden="true" /> Copied link
                          </>
                        ) : (
                          <>
                            <Copy size={14} aria-hidden="true" /> Share link with Project Admin
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};

export default PlaybookShowcaseModal;
