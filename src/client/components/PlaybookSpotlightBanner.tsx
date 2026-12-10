/**
 * Dismissible Agent Home spotlight showing top cross-team Playbooks without interrupting typing
 * or auto-opening a modal (Part 4, Item #2).
 */
import React, { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { usePlaybookShowcase } from '../hooks/usePlaybookShowcase';
import { PlaybookShowcaseModal } from './PlaybookShowcaseModal';
import styles from './PlaybookSpotlightBanner.module.css';

const DISMISS_KEY_PREFIX = 'apex:playbook-spotlight-dismissed:';

function readDismissed(userId: string): boolean {
  try {
    return window.localStorage.getItem(`${DISMISS_KEY_PREFIX}${userId}`) === '1';
  } catch {
    return false;
  }
}

interface PlaybookSpotlightBannerProps {
  userId?: string;
}

export const PlaybookSpotlightBanner: React.FC<PlaybookSpotlightBannerProps> = ({
  userId = 'default',
}) => {
  const [dismissed, setDismissed] = useState(() => readDismissed(userId));
  const [modalOpen, setModalOpen] = useState(false);
  const showcase = usePlaybookShowcase({ limit: 2, enabled: !dismissed });

  if (dismissed || !showcase.data || showcase.data.length === 0) return null;

  const top = showcase.data[0];

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(`${DISMISS_KEY_PREFIX}${userId}`, '1');
    } catch {
      // Ignore storage errors in private browsing.
    }
  };

  return (
    <>
      <aside
        className={styles.banner}
        aria-label="Playbook spotlight"
        {...{ 'data-testid': 'playbook-spotlight-banner' }}
      >
        <div className={styles.content}>
          <Sparkles size={15} className={styles.icon} aria-hidden="true" />
          <span className={styles.text}>
            Used by {top.projectsUsingCount} {top.projectsUsingCount === 1 ? 'team' : 'teams'}
            {' · '}
            {top.runsLast30Days} runs this month — <strong>{top.name}</strong>
          </span>
        </div>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => setModalOpen(true)}
            {...{ 'data-testid': 'playbook-spotlight-open' }}
          >
            See how teams use Playbooks
          </button>
          <button
            type="button"
            className={styles.dismissButton}
            onClick={handleDismiss}
            aria-label="Dismiss Playbook spotlight"
            {...{ 'data-testid': 'playbook-spotlight-dismiss' }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </aside>
      <PlaybookShowcaseModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        {...{ 'data-testid': 'playbook-spotlight-modal' }}
      />
    </>
  );
};

export default PlaybookSpotlightBanner;
