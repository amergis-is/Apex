/** The result a finished agent chat produced, shown with the chat that led to it. */
import React, { useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { MarkdownWithMermaid } from './MarkdownWithMermaid';
import styles from './PlaybookProposalCard.module.css';

interface PlaybookResultCardProps {
  title: string;
  report: string;
}

export const PlaybookResultCard: React.FC<PlaybookResultCardProps> = ({ title, report }) => {
  const [open, setOpen] = useState(true);
  return (
    <section className={styles.card} aria-label={title} {...{ 'data-testid': 'playbook-step-result' }}>
      <div className={styles.header}>
        <FileCheck2 size={16} aria-hidden className={styles.icon} />
        <h3 className={styles.title}>{title}</h3>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          {...{ 'data-testid': 'playbook-step-result-toggle' }}
        >
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open ? <div className={styles.body}><MarkdownWithMermaid content={report} /></div> : null}
    </section>
  );
};

export default PlaybookResultCard;
