import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { PlaybookShowcaseModule } from '../../shared/types/playbookShowcase';
import { PlaybookShowcaseModal } from './PlaybookShowcaseModal';
import styles from './PlaybookAutomatePill.module.css';

interface PlaybookAutomatePillProps {
  module: PlaybookShowcaseModule;
  label: string;
  'data-testid'?: string;
}

export const PlaybookAutomatePill: React.FC<PlaybookAutomatePillProps> = ({
  module,
  label,
  'data-testid': testId,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={styles.pill}
        onClick={() => setOpen(true)}
        {...{ 'data-testid': testId ?? `playbook-automate-pill-${module}` }}
      >
        <Sparkles size={13} aria-hidden="true" />
        <span>{label}</span>
      </button>
      <PlaybookShowcaseModal
        open={open}
        initialModule={module}
        onClose={() => setOpen(false)}
        {...{ 'data-testid': `playbook-automate-modal-${module}` }}
      />
    </>
  );
};

export default PlaybookAutomatePill;
