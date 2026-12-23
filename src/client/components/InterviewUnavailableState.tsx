import React from 'react';
import { useNavigate } from 'react-router-dom';
import styles from './InterviewUnavailableState.module.css';

/**
 * Neutral message for a missing Interview and for a person who cannot open it.
 * The state has no title, owner name, or Interview content.
 */
export const InterviewUnavailableState: React.FC = () => {
  const navigate = useNavigate();

  return (
    <div
      className={styles.container}
      role="status"
      {...{ 'data-testid': 'interview-unavailable-state' }}
    >
      <div className={styles.card}>
        <div className={styles.icon} aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor">
            <path d="M18 8h-1V6c0-2.76-2.24-5-5-5S7 3.24 7 6v2H6c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V10c0-1.1-.9-2-2-2zm-6 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zm3.1-9H8.9V6c0-1.71 1.39-3.1 3.1-3.1 1.71 0 3.1 1.39 3.1 3.1v2z" />
          </svg>
        </div>
        <h2 className={styles.title}>This interview isn&apos;t available</h2>
        <p className={styles.body}>
          You may not have access, or it may have been deleted. Ask the owner for access.
        </p>
        <button
          type="button"
          className={styles.backButton}
          onClick={() => navigate('/backlog')}
          {...{ 'data-testid': 'interview-unavailable-back-btn' }}
        >
          Go to Interviews
        </button>
      </div>
    </div>
  );
};
