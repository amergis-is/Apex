/** The agent's proposal, shown above the message box with the decision the assignee can make. */
import React, { useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { MarkdownWithMermaid } from './MarkdownWithMermaid';
import type { PlaybookStepChatDraft } from './usePlaybookStepChat';
import styles from './PlaybookProposalCard.module.css';

interface PlaybookProposalCardProps {
  draft: PlaybookStepChatDraft;
  canWrite: boolean;
  working: boolean;
  deciding: boolean;
  /** Rejecting sends the message box text as feedback, so it needs some. */
  hasFeedback: boolean;
  error: string | null;
  onApprove: () => void;
  onRequestChanges: () => void;
}

export const PlaybookProposalCard: React.FC<PlaybookProposalCardProps> = ({
  draft,
  canWrite,
  working,
  deciding,
  hasFeedback,
  error,
  onApprove,
  onRequestChanges,
}) => {
  const [open, setOpen] = useState(true);
  const title = draft.handoff ? 'Draft proposal' : 'Proposal to approve';
  const canDecide = canWrite && !draft.handoff;

  return (
    <section className={styles.card} aria-label={title} {...{ 'data-testid': 'playbook-interactive-proposal' }}>
      <div className={styles.header}>
        <FileCheck2 size={16} aria-hidden className={styles.icon} />
        <h3 className={styles.title}>{title}</h3>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          {...{ 'data-testid': 'playbook-interactive-proposal-toggle' }}
        >
          {open ? 'Hide' : 'Show'}
        </button>
      </div>
      {open ? (
        <div className={styles.body}>
          {draft.proposalReport
            ? <MarkdownWithMermaid content={draft.proposalReport} />
            : <pre className={styles.plain}>{draft.proposalText}</pre>}
        </div>
      ) : null}
      {draft.proposalReason && draft.turnCount > 0 ? <p className={styles.error} role="alert">{draft.proposalReason}</p> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {canDecide ? (
        <div className={styles.footer}>
          <button
            type="button"
            className={styles.approve}
            disabled={deciding || working || !draft.proposalOk}
            onClick={onApprove}
            {...{ 'data-testid': 'playbook-interactive-approve' }}
          >
            Approve
          </button>
          <button
            type="button"
            className={styles.reject}
            disabled={deciding || working || !hasFeedback}
            onClick={onRequestChanges}
            {...{ 'data-testid': 'playbook-interactive-reject' }}
          >
            Request changes
          </button>
          {!hasFeedback && !working ? (
            <span className={styles.hint}>To request changes, type them in the message box first.</span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};

export default PlaybookProposalCard;
