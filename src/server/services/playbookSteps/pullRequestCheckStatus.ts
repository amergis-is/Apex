export interface PullRequestCheckStatus {
  text: string;
  /** True unless every check that ran has passed. */
  attention: boolean;
  /** True while a later read can give a different answer. */
  pending: boolean;
}

/** One line about the CI checks of a pull request, or null when the counts are not valid. */
export function pullRequestCheckStatus(checks: unknown): PullRequestCheckStatus | null {
  if (!checks || typeof checks !== 'object') {
    return { text: 'Apex could not read the CI checks of this pull request.', attention: true, pending: false };
  }
  const { total, passed, failed, pending } = checks as Record<string, unknown>;
  if (typeof total !== 'number' || typeof passed !== 'number'
    || typeof failed !== 'number' || typeof pending !== 'number') return null;
  // GitHub also gives zero for a new commit whose CI has not started, so zero does not mean "none ran".
  if (total === 0) return { text: 'CI has not reported on this pull request yet.', attention: true, pending: true };
  // A skipped check did not run, so it does not count against the ones that passed.
  const skipped = total - passed - failed - pending;
  return {
    text: [
      `CI checks: ${passed} of ${total - skipped} passed`,
      ...(failed ? [`${failed} failed`] : []),
      ...(pending ? [`${pending} still running`] : []),
      ...(skipped > 0 ? [`${skipped} skipped or neutral`] : []),
    ].join(', ') + '.',
    attention: failed > 0 || pending > 0 || passed === 0,
    pending: pending > 0,
  };
}
