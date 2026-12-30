/**
 * Thrown by an adapter when a person can correct the problem and nothing was written outside Apex.
 *
 * The engine keeps the step retryable and saves its own position, so Retry runs the step again and
 * the run continues after it. Do not throw this after an external write may have happened: a second
 * attempt would repeat it.
 */
export class PlaybookStepBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlaybookStepBlockedError';
  }
}
