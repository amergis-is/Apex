/** The agent's proposal, shown above the message box with the decision the assignee can make. */
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileCheck2, Maximize2, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { changedLines, lineDiff } from '../utils/lineDiff';
import { MarkdownWithMermaid } from './MarkdownWithMermaid';
import type { PlaybookStepChatDraft } from './usePlaybookStepChat';
import styles from './PlaybookProposalCard.module.css';

interface PlaybookProposalCardProps {
  draft: PlaybookStepChatDraft;
  canWrite: boolean;
  working: boolean;
  deciding: boolean;
  /** The message box text. Rejecting sends it, so it needs some. The full view edits the same text. */
  feedback: string;
  onFeedbackChange: (text: string) => void;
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
  feedback,
  onFeedbackChange,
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
  const hasFeedback = Boolean(feedback.trim());
  const [full, setFull] = useState(false);
  const closeFull = () => setFull(false);
  const dialogRef = useDialogFocus<HTMLDivElement>(full, closeFull);

  const content = revised && comparing
    ? <ProposalChanges before={draft.previousReport} after={currentProposal} />
    : draft.proposalReport
      ? <MarkdownWithMermaid content={draft.proposalReport} />
      : <pre className={styles.plain}>{draft.proposalText}</pre>;
  const compareLabel = comparing ? 'Show full text' : 'Show changes';
  const approveDisabled = deciding || working || !draft.proposalOk;
  const rejectDisabled = deciding || working || !hasFeedback;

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
            {compareLabel}
          </button>
        ) : null}
        <button
          type="button"
          className={styles.toggle}
          aria-haspopup="dialog"
          onClick={() => setFull(true)}
          {...{ 'data-testid': 'playbook-interactive-proposal-expand' }}
        >
          <Maximize2 size={13} aria-hidden /> Full view
        </button>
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
          {content}
        </div>
      ) : null}
      {draft.proposalReason && draft.turnCount > 0 ? <p className={styles.error} role="alert">{draft.proposalReason}</p> : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      {canDecide ? (
        <div className={styles.footer}>
          <button
            type="button"
            className={styles.approve}
            disabled={approveDisabled}
            onClick={onApprove}
            {...{ 'data-testid': 'playbook-interactive-approve' }}
          >
            Approve
          </button>
          <button
            type="button"
            className={styles.reject}
            disabled={rejectDisabled}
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
      {full ? createPortal(
        <div className={styles.overlay}>
          <div
            ref={dialogRef}
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            {...{ 'data-testid': 'playbook-interactive-proposal-full' }}
          >
            <div className={styles.header}>
              <FileCheck2 size={16} aria-hidden className={styles.icon} />
              <h3 className={styles.title}>{title}</h3>
              {revised ? (
                <button
                  type="button"
                  className={styles.toggle}
                  aria-pressed={comparing}
                  onClick={() => setComparing((value) => !value)}
                  {...{ 'data-testid': 'playbook-interactive-proposal-full-changes' }}
                >
                  {compareLabel}
                </button>
              ) : null}
              <button
                type="button"
                className={styles.toggle}
                aria-label="Close full view"
                onClick={closeFull}
                {...{ 'data-testid': 'playbook-interactive-proposal-full-close' }}
              >
                <X size={16} aria-hidden />
              </button>
            </div>
            <div
              className={`${styles.body} ${styles.fullBody}`}
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a keyboard user must be able to scroll the text
              tabIndex={0}
              role="region"
              aria-label="Proposal text"
            >
              <div className={styles.reading}>{content}</div>
            </div>
            {draft.proposalReason && draft.turnCount > 0
              ? <p className={styles.error} role="alert">{draft.proposalReason}</p>
              : null}
            {error ? <p className={styles.error} role="alert">{error}</p> : null}
            {canDecide ? (
              <div className={styles.fullFooter}>
                <textarea
                  className={styles.feedback}
                  rows={2}
                  value={feedback}
                  placeholder="To request changes, type them here…"
                  aria-label="Changes to request"
                  onChange={(event) => onFeedbackChange(event.target.value)}
                  {...{ 'data-testid': 'playbook-interactive-proposal-full-feedback' }}
                />
                <button
                  type="button"
                  className={styles.approve}
                  disabled={approveDisabled}
                  onClick={onApprove}
                  {...{ 'data-testid': 'playbook-interactive-proposal-full-approve' }}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className={styles.reject}
                  disabled={rejectDisabled}
                  onClick={() => { onRequestChanges(); closeFull(); }}
                  {...{ 'data-testid': 'playbook-interactive-proposal-full-reject' }}
                >
                  Request changes
                </button>
              </div>
            ) : null}
          </div>
        </div>,
        document.body,
      ) : null}
    </section>
  );
};

export default PlaybookProposalCard;
