/**
 * Proactive feedback prompt for Agent Home (issue #335). One overall 1 to 5
 * rating and an optional comment. The server decides when a user is eligible
 * (at most once every 30 days after a submit or a dismissal).
 *
 * Mounted in App.tsx outside the Home keep-alive container: the Home chat panel
 * is an absolute overlay and would cover a banner inside AgentHome.
 */
import React, { useEffect, useRef, useState } from 'react';
import { MessageSquare, X } from 'lucide-react';
import { useFeatureFlag } from '../hooks/useFeatureFlags';
import { useUserFeedbackPrompt, useUserFeedbackPromptActions } from '../hooks/useUserFeedback';
import { USER_FEEDBACK_FLAG } from '../../shared/types/featureFlags';
import {
  USER_FEEDBACK_MAX_COMMENT_LENGTH,
  type UserFeedbackRating,
} from '../../shared/types/userFeedback';
import styles from './UserFeedbackPrompt.module.css';

const RATINGS: readonly UserFeedbackRating[] = [1, 2, 3, 4, 5];
const THANKS_VISIBLE_MS = 5000;

type Phase = 'asking' | 'thanks' | 'closed';

interface UserFeedbackPromptProps {
  /** The project Home is showing. The server needs it to evaluate the flag. */
  project: string;
  /** False while Home is hidden. A hidden prompt asks and records nothing. */
  isActive: boolean;
}

const UserFeedbackPromptContent: React.FC<UserFeedbackPromptProps> = ({ project, isActive }) => {
  const status = useUserFeedbackPrompt(project, isActive);
  const { markShown, dismiss, submit } = useUserFeedbackPromptActions(project);
  const recordShown = markShown.mutate;
  const [phase, setPhase] = useState<Phase>('asking');
  const [rating, setRating] = useState<UserFeedbackRating | null>(null);
  const [comment, setComment] = useState('');
  const shownRecordedRef = useRef(false);
  const dialogRef = useRef<HTMLElement | null>(null);

  const visible = isActive && (phase === 'thanks' || (phase === 'asking' && status.data?.eligible === true));

  // Record "shown" once, only while the prompt is on screen.
  useEffect(() => {
    if (!visible || phase !== 'asking' || shownRecordedRef.current) return;
    shownRecordedRef.current = true;
    recordShown();
  }, [visible, phase, recordShown]);

  // Close the thank-you message after a few seconds.
  useEffect(() => {
    if (phase !== 'thanks') return undefined;
    const timer = window.setTimeout(() => setPhase('closed'), THANKS_VISIBLE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Move focus into the dialog so Escape works without a click first.
  useEffect(() => {
    if (visible) dialogRef.current?.focus();
  }, [visible, phase]);

  if (!visible) return null;

  const handleDismiss = () => {
    if (phase === 'asking') dismiss.mutate();
    setPhase('closed');
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (rating === null || submit.isPending) return;
    submit.mutate(
      { rating, ...(comment.trim() ? { comment: comment.trim() } : {}) },
      { onSuccess: () => setPhase('thanks') },
    );
  };

  if (phase === 'thanks') {
    return (
      <div className={styles.backdrop}>
        <section
          ref={dialogRef}
          tabIndex={-1}
          className={styles.dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-feedback-title"
          data-testid="user-feedback-prompt"
        >
          <div className={styles.header}>
            <span id="user-feedback-title" className={styles.title} data-testid="user-feedback-thanks">
              Thank you. Your feedback helps us improve Apex.
            </span>
            <button
              type="button"
              className={styles.closeButton}
              onClick={handleDismiss}
              aria-label="Close feedback message"
              data-testid="user-feedback-close"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>
    );
  }

  // The backdrop does not dismiss. Only the buttons and Escape do, so a stray
  // click never starts the 30-day cooldown. Escape works only while focus is
  // inside the dialog, so Escape pressed elsewhere never starts the cooldown.
  return (
    <div className={styles.backdrop}>
    {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
    <section
      ref={dialogRef}
      tabIndex={-1}
      className={styles.dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-feedback-title"
      data-testid="user-feedback-prompt"
      onKeyDown={(event) => {
        if (event.key === 'Escape') handleDismiss();
      }}
    >
      <form onSubmit={handleSubmit} noValidate data-testid="user-feedback-form">
        <div className={styles.header}>
          <span id="user-feedback-title" className={styles.title}>
            <MessageSquare size={15} className={styles.icon} aria-hidden="true" />
            How is Apex working for you?
          </span>
          <button
            type="button"
            className={styles.closeButton}
            onClick={handleDismiss}
            aria-label="Not now"
            data-testid="user-feedback-dismiss"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <fieldset className={styles.ratingGroup}>
          <legend className={styles.legend}>Overall rating, from 1 (poor) to 5 (excellent)</legend>
          <div className={styles.ratings}>
            {RATINGS.map((value) => (
              <label
                key={value}
                className={`${styles.ratingOption} ${rating === value ? styles.ratingOptionSelected : ''}`}
              >
                <input
                  type="radio"
                  name="user-feedback-rating"
                  value={value}
                  checked={rating === value}
                  onChange={() => setRating(value)}
                  className={styles.ratingInput}
                  data-testid={`user-feedback-rating-${value}`}
                />
                <span aria-hidden="true">{value}</span>
                <span className={styles.srOnly}>{value} out of 5</span>
              </label>
            ))}
          </div>
        </fieldset>

        {rating !== null && (
          <div className={styles.commentBlock}>
            <label className={styles.commentLabel} htmlFor="user-feedback-comment">
              Anything you want to add? (optional)
            </label>
            <textarea
              id="user-feedback-comment"
              className={styles.comment}
              value={comment}
              maxLength={USER_FEEDBACK_MAX_COMMENT_LENGTH}
              rows={3}
              onChange={(event) => setComment(event.target.value)}
              data-testid="user-feedback-comment"
            />
            <span className={styles.counter} data-testid="user-feedback-counter">
              {comment.length}/{USER_FEEDBACK_MAX_COMMENT_LENGTH}
            </span>
          </div>
        )}

        <div className={styles.footer}>
          <span className={styles.notice} data-testid="user-feedback-notice">
            Apex admins see your name and email with your response.
          </span>
          <div className={styles.actions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={handleDismiss}
              data-testid="user-feedback-not-now"
            >
              Not now
            </button>
            <button
              type="submit"
              className={styles.primaryButton}
              disabled={rating === null || submit.isPending}
              data-testid="user-feedback-submit"
            >
              {submit.isPending ? 'Sending…' : 'Send feedback'}
            </button>
          </div>
        </div>

        {submit.isError && (
          <p className={styles.error} role="alert" data-testid="user-feedback-error">
            {submit.error.message || 'Could not send your feedback. Try again.'}
          </p>
        )}
      </form>
    </section>
    </div>
  );
};

/**
 * Top-level flag split. With the flag off nothing mounts, so no request runs.
 */
export const UserFeedbackPrompt: React.FC<UserFeedbackPromptProps> = ({ project, isActive }) => {
  const enabled = useFeatureFlag(USER_FEEDBACK_FLAG, project);

  // @feature-flag:user-feedback start winner=enabled
  return enabled ? (
    // @feature-flag:user-feedback enabled-start
    <UserFeedbackPromptContent project={project} isActive={isActive} />
    // @feature-flag:user-feedback enabled-end
  ) : (
    // @feature-flag:user-feedback disabled-start
    null
    // @feature-flag:user-feedback disabled-end
  );
  // @feature-flag:user-feedback end
};

export default UserFeedbackPrompt;
