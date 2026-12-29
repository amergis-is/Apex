/** The agent's proposal, shown above the message box with the decision the assignee can make. */
import React, { useMemo, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { changedLines, lineDiff } from '../utils/lineDiff';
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

const DIFF_SIGN = { added: '+ ', removed: '- ', same: '  ' } as const;

const ProposalChanges: React.FC<{ before: string; after: string }> = ({ before, after }) => {
  const lines = useMemo(() => {
    const diff = lineDiff(before, after);
    return diff && changedLines(diff);
  }, [before, after]);
  if (!lines) return <p className={styles.plain}>The two drafts are too long to compare here.</p>;
  return (
    <pre className={styles.diff} {...{ 'data-testid': 'playbook-interactive-proposal-diff' }}>
      {lines.map((line, index) => (
        <span key={index} className={styles.diffLine} data-kind={line.kind}>
          {line.kind === 'gap' ? `… ${line.count} unchanged lines` : `${DIFF_SIGN[line.kind]}${line.text}`}
        </span>
      ))}
    </pre>
  );
};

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
  const [comparing, setComparing] = useState(false);
  const currentProposal = draft.proposalReport || draft.proposalText;
  const revised = Boolean(
    draft.previousReport && currentProposal && draft.previousReport !== currentProposal,
  );
  const title = draft.handoff ? 'Draft proposal' : 'Proposal to approve';
  const canDecide = canWrite && !draft.handoff;

  return (
    <section className={styles.card} aria-label={title} {...{ 'data-testid': 'playbook-interactive-proposal' }}>
      <div className={styles.header}>
        <FileCheck2 size={16} aria-hidden className={styles.icon} />
        <h3 className={styles.title}>{title}</h3>
        {revised && open ? (
          <button
            type="button"
            className={styles.toggle}
            aria-pressed={comparing}
            onClick={() => setComparing((value) => !value)}
            {...{ 'data-testid': 'playbook-interactive-proposal-changes' }}
          >
            {comparing ? 'Show full text' : 'Show changes'}
          </button>
        ) : null}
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
          {revised && comparing
            ? <ProposalChanges before={draft.previousReport} after={currentProposal} />
            : draft.proposalReport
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
