import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  QA_LAB_BUG_MAX_ATTACHMENTS,
  QA_LAB_BUG_MAX_ATTACHMENT_BYTES,
  QA_LAB_BUG_MAX_DESCRIPTION_LENGTH,
  QA_LAB_BUG_MAX_TITLE_LENGTH,
  type QaLabWorkItemBug,
} from '../../shared/types/qaLab';
import { useCreateWorkItemBug, useQaLabAssignableUsers } from '../hooks/useQaLab';
import styles from './QaLabCreateBugModal.module.css';

export interface QaLabCreateBugModalProps {
  project: string;
  workItemId: number;
  workItemTitle: string;
  parentWorkItemUrl?: string;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]):not([tabindex="-1"]), textarea:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const QaLabCreateBugModal: React.FC<QaLabCreateBugModalProps> = ({
  project,
  workItemId,
  workItemTitle,
  parentWorkItemUrl,
  onClose,
}) => {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [createdBug, setCreatedBug] = useState<QaLabWorkItemBug | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const successHeadingRef = useRef<HTMLHeadingElement>(null);

  const mutation = useCreateWorkItemBug(project, workItemId);
  const assignableUsers = useQaLabAssignableUsers(project);
  const isPending = mutation.isPending;

  useEffect(() => {
    titleInputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (createdBug) {
      successHeadingRef.current?.focus();
    }
  }, [createdBug]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      if (!isPending) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleEscape, true);
    return () => document.removeEventListener('keydown', handleEscape, true);
  }, [isPending, onClose]);

  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      return;
    }
    if (event.key !== 'Tab' || !dialogRef.current) return;

    const focusable = Array.from(
      dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
    );
    if (focusable.length === 0) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement | null;

    if (event.shiftKey) {
      if (!active || active === first || !dialogRef.current.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !dialogRef.current.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };

  const addFiles = (incoming: File[]) => {
    if (isPending || incoming.length === 0) return;

    const accepted: File[] = [];
    const errors: string[] = [];

    for (const file of incoming) {
      if (file.size === 0) {
        errors.push(`${file.name} is empty`);
        continue;
      }
      if (file.size > QA_LAB_BUG_MAX_ATTACHMENT_BYTES) {
        errors.push(`${file.name} is over 10 MB`);
        continue;
      }
      if (files.length + accepted.length >= QA_LAB_BUG_MAX_ATTACHMENTS) {
        errors.push(
          `${file.name} was not added. A Bug can have up to ${QA_LAB_BUG_MAX_ATTACHMENTS} attachments`,
        );
        continue;
      }
      accepted.push(file);
    }

    if (accepted.length > 0) {
      setFiles((prev) => [...prev, ...accepted]);
    }
    setFileError(errors.length > 0 ? errors.join('. ') : null);
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files ? Array.from(event.target.files) : [];
    addFiles(selected);
    event.target.value = '';
  };

  const handleDragOver = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
  };

  const handleDrop = (event: React.DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (isPending) return;
    const dropped = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
    addFiles(dropped);
  };

  const handleRemoveFile = (index: number) => {
    if (isPending) return;
    setFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setTitleError('Title is required');
      titleInputRef.current?.focus();
      return;
    }

    try {
      const bug = await mutation.mutateAsync({
        title: trimmedTitle,
        description,
        assignedTo: assignedTo || undefined,
        files,
      });
      setCreatedBug(bug);
    } catch {
      // Error state is rendered from mutation.error while preserving form inputs.
    }
  };

  const isUnknownError = mutation.error?.kind === 'unknown';
  const isRejectionError = !!mutation.error && !isUnknownError;
  const submitLabel = isPending
    ? 'Creating…'
    : isUnknownError
      ? 'Create anyway'
      : 'Create';

  const safeParentUrl =
    parentWorkItemUrl && parentWorkItemUrl.startsWith('https://') ? parentWorkItemUrl : null;
  const safeCreatedUrl =
    createdBug && createdBug.url.startsWith('https://') ? createdBug.url : null;

  return createPortal(
    <div
      className={styles.overlay}
      {...{ 'data-testid': 'qa-lab-create-bug-overlay' }}
    >
      <div
        ref={dialogRef}
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="qa-lab-create-bug-heading"
        onKeyDown={handleDialogKeyDown}
        {...{ 'data-testid': 'qa-lab-create-bug-modal' }}
      >
        <div className={styles.header}>
          <div className={styles.headerText}>
            <h2 id="qa-lab-create-bug-heading" className={styles.heading}>
              Create bug
            </h2>
            <p className={styles.subtitle}>
              Child of #{workItemId} · {workItemTitle}
            </p>
          </div>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label="Close"
            disabled={isPending}
            onClick={onClose}
            {...{ 'data-testid': 'qa-lab-create-bug-close' }}
          >
            ×
          </button>
        </div>

        {createdBug ? (
          <div {...{ 'data-testid': 'qa-lab-create-bug-success' }}>
            <div className={styles.successBody}>
              <h3
                ref={successHeadingRef}
                className={styles.successHeading}
                role="status"
                tabIndex={-1}
                {...{ 'data-testid': 'qa-lab-create-bug-success-heading' }}
              >
                Bug created
              </h3>
              <p className={styles.successSubtitle}>
                The Bug is a child of #{workItemId}.
              </p>
              <span
                className={styles.successPill}
                {...{ 'data-testid': 'qa-lab-create-bug-success-id' }}
              >
                Bug #{createdBug.id}
              </span>
              {safeCreatedUrl && (
                <a
                  href={safeCreatedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={styles.successLink}
                  {...{ 'data-testid': 'qa-lab-create-bug-success-link' }}
                >
                  Open Bug #{createdBug.id} in Azure DevOps
                </a>
              )}
            </div>
            <div className={styles.footer}>
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={onClose}
                {...{ 'data-testid': 'qa-lab-create-bug-done' }}
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form
            className={styles.form}
            noValidate
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
            {...{ 'data-testid': 'qa-lab-create-bug-form' }}
          >
            <div className={styles.body}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="qa-lab-create-bug-title">
                  Title
                </label>
                <input
                  ref={titleInputRef}
                  id="qa-lab-create-bug-title"
                  type="text"
                  className={styles.input}
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    if (titleError) setTitleError(null);
                  }}
                  maxLength={QA_LAB_BUG_MAX_TITLE_LENGTH}
                  aria-required="true"
                  aria-invalid={titleError ? 'true' : undefined}
                  aria-describedby={titleError ? 'qa-lab-create-bug-title-error' : undefined}
                  disabled={isPending}
                  {...{ 'data-testid': 'qa-lab-create-bug-title' }}
                />
                {titleError && (
                  <p
                    id="qa-lab-create-bug-title-error"
                    className={styles.fieldError}
                    role="alert"
                    {...{ 'data-testid': 'qa-lab-create-bug-title-error' }}
                  >
                    {titleError}
                  </p>
                )}
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="qa-lab-create-bug-description">
                  Description <span className={styles.optional}>(optional)</span>
                </label>
                <textarea
                  id="qa-lab-create-bug-description"
                  className={styles.textarea}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={QA_LAB_BUG_MAX_DESCRIPTION_LENGTH}
                  disabled={isPending}
                  {...{ 'data-testid': 'qa-lab-create-bug-description' }}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="qa-lab-create-bug-assignee">
                  Assign to <span className={styles.optional}>(optional)</span>
                </label>
                <select
                  id="qa-lab-create-bug-assignee"
                  className={styles.input}
                  value={assignedTo}
                  onChange={(event) => setAssignedTo(event.target.value)}
                  disabled={isPending}
                  {...{ 'data-testid': 'qa-lab-create-bug-assignee' }}
                >
                  <option value="">Unassigned</option>
                  {(assignableUsers.data?.users ?? []).map((user) => (
                    <option key={user.email} value={user.email}>
                      {user.name}
                    </option>
                  ))}
                </select>
                {assignableUsers.isLoading && (
                  <p className={styles.fileError} aria-live="polite">Loading people…</p>
                )}
                {assignableUsers.isError && (
                  <p
                    className={styles.fileError}
                    role="status"
                    {...{ 'data-testid': 'qa-lab-create-bug-assignee-error' }}
                  >
                    Could not load people. You can still create the Bug unassigned.
                  </p>
                )}
              </div>

              <div
                className={styles.attachmentSection}
                onDragOver={handleDragOver}
                onDrop={handleDrop}
              >
                <span className={styles.label}>
                  Attachments <span className={styles.optional}>(optional)</span>
                </span>
                <button
                  type="button"
                  className={styles.attachBtn}
                  aria-label="Add attachments"
                  disabled={isPending}
                  onClick={() => fileInputRef.current?.click()}
                  {...{ 'data-testid': 'qa-lab-create-bug-attach' }}
                >
                  Add attachments or drop files here
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  disabled={isPending}
                  tabIndex={-1}
                  className={styles.hiddenFileInput}
                  onChange={handleFileChange}
                  {...{ 'data-testid': 'qa-lab-create-bug-file-input' }}
                />
                {fileError && (
                  <p
                    className={styles.fileError}
                    aria-live="polite"
                    {...{ 'data-testid': 'qa-lab-create-bug-file-error' }}
                  >
                    {fileError}
                  </p>
                )}
                {files.length > 0 && (
                  <ul className={styles.chipList}>
                    {files.map((file, index) => (
                      <li
                        key={`${file.name}-${file.size}-${index}`}
                        className={styles.chip}
                        {...{ 'data-testid': `qa-lab-create-bug-file-${index}` }}
                      >
                        <span className={styles.chipName}>{file.name}</span>
                        <span className={styles.chipSize}>{formatBytes(file.size)}</span>
                        <button
                          type="button"
                          className={styles.chipRemove}
                          aria-label={`Remove ${file.name}`}
                          disabled={isPending}
                          onClick={() => handleRemoveFile(index)}
                          {...{ 'data-testid': `qa-lab-create-bug-file-remove-${index}` }}
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {isPending && (
                <p
                  className={styles.progressLine}
                  role="status"
                  {...{ 'data-testid': 'qa-lab-create-bug-progress' }}
                >
                  Creating bug in Azure DevOps…
                </p>
              )}
            </div>

            {isUnknownError && (
              <div
                className={styles.unknownBanner}
                role="alert"
                {...{ 'data-testid': 'qa-lab-create-bug-unknown' }}
              >
                <p className={styles.bannerMessage}>
                  Azure DevOps did not answer. The Bug may already exist.
                </p>
                {safeParentUrl && (
                  <a
                    href={safeParentUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={styles.bannerLink}
                    {...{ 'data-testid': 'qa-lab-create-bug-parent-link' }}
                  >
                    Check #{workItemId} in Azure DevOps
                  </a>
                )}
              </div>
            )}

            {isRejectionError && mutation.error && (
              <div
                className={styles.errorBanner}
                role="alert"
                {...{ 'data-testid': 'qa-lab-create-bug-error' }}
              >
                <p className={styles.bannerHeading}>Azure DevOps error</p>
                <p className={styles.bannerMessage}>{mutation.error.message}</p>
              </div>
            )}

            <div className={styles.footer}>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={isPending}
                onClick={onClose}
                {...{ 'data-testid': 'qa-lab-create-bug-cancel' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={styles.primaryBtn}
                disabled={isPending}
                {...{ 'data-testid': 'qa-lab-create-bug-submit' }}
              >
                {submitLabel}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
};
