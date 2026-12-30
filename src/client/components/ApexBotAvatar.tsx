import React from 'react';
import styles from './ApexBotAvatar.module.css';

interface ApexBotAvatarProps {
  size?: number;
  testId?: string;
}

/**
 * Apex bot shown before a live agent status, in the colors of the selected theme.
 * It is decorative: the status text beside it tells what the agent does.
 */
export const ApexBotAvatar: React.FC<ApexBotAvatarProps> = ({ size = 20, testId }) => (
  <svg
    className={styles.avatar}
    viewBox="0 0 96 96"
    width={size}
    height={size}
    fill="none"
    aria-hidden="true"
    focusable="false"
    {...(testId ? { 'data-testid': testId } : {})}
  >
    <path className={styles.antenna} d="M48 24V10" />
    <circle className={styles.head} cx="48" cy="9" r="7" />
    <rect className={styles.head} x="8" y="22" width="80" height="66" rx="22" />
    <path className={styles.visor} d="M29 63L48 45L67 63" />
  </svg>
);
