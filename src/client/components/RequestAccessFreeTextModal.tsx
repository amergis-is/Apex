import React, { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { REQUEST_ACCESS_REASON_MAX } from '../../shared/types/platformAdmin';
import { useCreateProjectAccessRequests } from '../hooks/usePlatformAdmin';
import styles from './ProjectSelector.module.css';

const freeTextRequestSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, 'Please describe why you need access.')
    .max(REQUEST_ACCESS_REASON_MAX, `Maximum ${REQUEST_ACCESS_REASON_MAX} characters.`),
});

type FreeTextRequestFormValues = z.infer<typeof freeTextRequestSchema>;

interface RequestAccessFreeTextModalProps {
  onClose: () => void;
  onSent: () => void;
  'data-testid'?: string;
}

export const RequestAccessFreeTextModal: React.FC<RequestAccessFreeTextModalProps> = ({
  onClose,
  onSent,
  'data-testid': dataTestId,
}) => {
  const [submitFailed, setSubmitFailed] = useState(false);
  const createRequests = useCreateProjectAccessRequests();
  const {
    register,
    handleSubmit,
    control,
    formState: { isSubmitting },
  } = useForm<FreeTextRequestFormValues>({
    resolver: zodResolver(freeTextRequestSchema),
    defaultValues: { reason: '' },
  });

  const rawReason = useWatch({ control, name: 'reason' }) ?? '';
  const rawLength = rawReason.length;
  const trimmedLength = rawReason.trim().length;
  const pending = isSubmitting || createRequests.isPending;
  const isAtLimit = rawLength >= REQUEST_ACCESS_REASON_MAX;
  const isSubmitDisabled = pending || trimmedLength < 1 || trimmedLength > REQUEST_ACCESS_REASON_MAX;

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pending) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, pending]);

  const onSubmit = async (values: FreeTextRequestFormValues) => {
    setSubmitFailed(false);
    try {
      await createRequests.mutateAsync({ reason: values.reason });
      onSent();
    } catch {
      setSubmitFailed(true);
    }
  };

  return (
    <div className={styles.modalBackdrop} {...(dataTestId ? { 'data-testid': dataTestId } : {})}>
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-access-title"
        {...{ 'data-testid': 'project-request-access-dialog' }}
      >
        <div className={styles.modalHeader}>
          <div>
            <h2 id="request-access-title" className={styles.modalTitle}>
              Request Project Access
            </h2>
            <p className={styles.modalSubtitle}>
              Tell us why you need access and a super admin will review your request.
            </p>
          </div>
          <button
            type="button"
            className={styles.iconButton}
            onClick={onClose}
            disabled={pending}
            aria-label="Close request access"
            {...{ 'data-testid': 'project-request-access-close' }}
          >
            &times;
          </button>
        </div>

        <form
          className={styles.requestForm}
          onSubmit={(event) => void handleSubmit(onSubmit)(event)}
          {...{ 'data-testid': 'project-request-access-form' }}
        >
          <div className={styles.freeTextField}>
            <label htmlFor="request-access-reason-input" className={styles.freeTextLabel}>
              What are you requesting access for?{' '}
              <span className={styles.requiredMark} aria-hidden="true">
                *
              </span>
            </label>
            <textarea
              id="request-access-reason-input"
              rows={5}
              maxLength={REQUEST_ACCESS_REASON_MAX}
              placeholder="Describe your reason for requesting access…"
              className={`${styles.freeTextTextarea} ${submitFailed ? styles.freeTextTextareaError : ''}`}
              disabled={pending}
              aria-required="true"
              aria-describedby="request-access-counter"
              aria-invalid={submitFailed ? 'true' : undefined}
              {...register('reason')}
              {...{ 'data-testid': 'project-request-access-reason' }}
            />
            <div className={styles.counterRow}>
              <span
                id="request-access-counter"
                className={`${styles.counter} ${isAtLimit ? styles.counterAtLimit : ''}`}
                aria-live="polite"
                {...{ 'data-testid': 'project-request-access-counter' }}
              >
                {rawLength} / {REQUEST_ACCESS_REASON_MAX}
              </span>
            </div>
          </div>

          {pending && (
            <div className={styles.sendingRow} role="status" aria-live="polite">
              <div className={styles.spinner} />
              <span>Sending your request…</span>
            </div>
          )}

          {submitFailed && (
            <p
              className={styles.errorBanner}
              role="alert"
              {...{ 'data-testid': 'project-request-access-error' }}
            >
              Your request was not sent. Please try again.
            </p>
          )}

          <div className={styles.modalActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={onClose}
              disabled={pending}
              {...{ 'data-testid': 'project-request-access-cancel' }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={styles.platformAdminButton}
              disabled={isSubmitDisabled}
              {...{ 'data-testid': 'project-request-access-submit' }}
            >
              {pending ? 'Submitting…' : 'Submit'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
