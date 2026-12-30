import React from 'react';
import {
  useDesktopTeamMembers,
  useRemoveDesktopTeamMember,
  useReviewDesktopTeamRequest,
} from '../hooks/usePlatformAdmin';
import styles from './PlatformAdmin.module.css';

/** Join requests and current members of the desktop teams. */
export const DesktopTeamMembers: React.FC = () => {
  const membersQuery = useDesktopTeamMembers();
  const review = useReviewDesktopTeamRequest();
  const remove = useRemoveDesktopTeamMember();

  const members = membersQuery.data ?? [];
  const pending = members.filter((member) => member.status === 'pending');
  const approved = members.filter((member) => member.status === 'approved');
  const busy = review.isPending || remove.isPending;
  const error = membersQuery.error ?? review.error ?? remove.error;

  return (
    <section
      className={styles.section}
      aria-labelledby="desktop-team-requests-title"
      {...{ 'data-testid': 'platform-admin-desktop-team-members' }}
    >
      <div className={styles.sectionHeader}>
        <div>
          <h2 id="desktop-team-requests-title" className={styles.sectionTitle}>Join Requests</h2>
          <p className={styles.sectionHint}>
            An approved user gets a copy of the team&apos;s repositories on their computer.
          </p>
        </div>
        <span className={styles.countBadge}>{pending.length} pending</span>
      </div>

      {error && <div className={styles.error} role="alert">{error.message}</div>}

      {membersQuery.isLoading ? (
        <p className={styles.muted}>Loading join requests…</p>
      ) : pending.length === 0 ? (
        <p className={styles.muted}>No pending join requests.</p>
      ) : (
        <div className={styles.userAccessList} role="list" aria-label="Pending join requests">
          {pending.map((member) => (
            <article key={member.id} className={styles.requestCard} role="listitem">
              <div>
                <h3 className={styles.cardTitle}>{member.displayName}</h3>
                <p className={styles.muted}>{member.email}</p>
                <p className={styles.muted}>
                  Team: {member.teamName} · {new Date(member.requestedAt).toLocaleString()}
                </p>
              </div>
              <div className={styles.userAccessRowActions}>
                <button
                  type="button"
                  className={styles.primaryButton}
                  disabled={busy}
                  aria-label={`Approve ${member.displayName} for ${member.teamName}`}
                  onClick={() => review.mutate({ id: member.id, decision: 'approve' })}
                  {...{ 'data-testid': `platform-admin-desktop-request-approve-${member.id}` }}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={busy}
                  aria-label={`Decline ${member.displayName} for ${member.teamName}`}
                  onClick={() => review.mutate({ id: member.id, decision: 'reject' })}
                  {...{ 'data-testid': `platform-admin-desktop-request-reject-${member.id}` }}
                >
                  Decline
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {approved.length > 0 && (
        <details {...{ 'data-testid': 'platform-admin-desktop-team-member-list' }}>
          <summary>Members ({approved.length})</summary>
          <p className={styles.muted}>
            Remove stops new downloads and updates. Files already on the computer stay there.
          </p>
          <div className={styles.userAccessList} role="list" aria-label="Team members">
            {approved.map((member) => (
              <article key={member.id} className={styles.requestCard} role="listitem">
                <span>{member.displayName} · {member.teamName}</span>
                <div className={styles.userAccessRowActions}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={busy}
                    aria-label={`Remove ${member.displayName} from ${member.teamName}`}
                    onClick={() => remove.mutate({ id: member.id })}
                    {...{ 'data-testid': `platform-admin-desktop-member-remove-${member.id}` }}
                  >
                    Remove
                  </button>
                </div>
              </article>
            ))}
          </div>
        </details>
      )}
    </section>
  );
};
