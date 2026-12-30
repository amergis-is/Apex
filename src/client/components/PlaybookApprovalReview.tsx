/** An approval step waiting for a decision: the report first, then the decision in a fixed footer. */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { PLAYBOOK_GATE_NOTE_MAX } from '../../shared/types/playbook';
import type { PlaybookStepRun } from '../../shared/types/playbook';
import { usePlaybookGateDecision } from '../hooks/usePlaybookRuns';
import { readableMarkdown } from '../utils/htmlToMarkdown';
import { MarkdownWithMermaid } from './MarkdownWithMermaid';
import styles from './PlaybookApprovalReview.module.css';

export type PlaybookReportStatus = 'pending' | 'ready' | 'unavailable' | 'load-failed';

const NO_REPORT_TEXT: Record<PlaybookReportStatus, string> = {
  pending: 'Loading the finding…',
  unavailable: 'The playbook graph did not load, so the finding cannot be shown yet.',
  'load-failed': 'The finding could not be loaded. Open the agent step to read it.',
  ready: 'The agent step did not save a report, so there is nothing here to read. Open the agent step and check its log.',
};

interface PlaybookApprovalReviewProps {
  project: string;
  runId: string;
  step: PlaybookStepRun;
  report: string | null;
  reportStatus: PlaybookReportStatus;
}

export const PlaybookApprovalReview: React.FC<PlaybookApprovalReviewProps> = ({
  project,
  runId,
  step,
  report,
  reportStatus,
}) => {
  const [note, setNote] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  const hasReport = Boolean(report);
  // Reading starts at the top, also when the report arrives after the step opens.
  useLayoutEffect(() => {
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [step.id, hasReport]);
  const decision = usePlaybookGateDecision(project, runId, step.id);
  const subject = typeof step.inputInline?.subject === 'string' ? step.inputInline.subject : '';
  const decide = (value: 'approved' | 'rejected') => decision.mutate({
    decision: value,
    ...(note.trim() ? { comment: note.trim() } : {}),
  });

  return (
    <div className={styles.review} {...{ 'data-testid': 'playbook-live-step-decision' }}>
      <div ref={contentRef} className={styles.content} {...{ 'data-testid': 'playbook-live-step-content' }}>
        {subject ? <h3 className={styles.subject}>{subject}</h3> : null}
        {report ? (
          <div className={styles.report} {...{ 'data-testid': 'playbook-live-step-report' }}>
            <MarkdownWithMermaid content={readableMarkdown(report)} />
          </div>
        ) : (
          <p className={styles.missing}>{NO_REPORT_TEXT[reportStatus]}</p>
        )}
      </div>
      <div className={styles.footer}>
        <label className={styles.note}>
          Note for the next steps (optional)
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            maxLength={PLAYBOOK_GATE_NOTE_MAX}
            rows={2}
            placeholder="For example: Go with Option B."
            disabled={decision.isPending}
            {...{ 'data-testid': 'playbook-live-step-note' }}
          />
        </label>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.approve}
            disabled={decision.isPending}
            onClick={() => decide('approved')}
            {...{ 'data-testid': 'playbook-live-step-approve' }}
          >
            {decision.isPending ? 'Saving…' : 'Approve'}
          </button>
          <button
            type="button"
            className={styles.reject}
            disabled={decision.isPending}
            onClick={() => decide('rejected')}
            {...{ 'data-testid': 'playbook-live-step-reject' }}
          >
            Reject
          </button>
          <span className={styles.hint}>The steps after this approval act on your decision.</span>
        </div>
        {decision.isError ? <p className={styles.error} role="alert">{decision.error.message}</p> : null}
      </div>
    </div>
  );
};

export default PlaybookApprovalReview;
