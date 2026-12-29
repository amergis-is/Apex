import type { AiRunV2RepositoryWait } from '../../../shared/types/aiRunV2DocumentSpec';

/**
 * How long a V2 document run waits while the repository read service fetches its pinned commit,
 * such as right after a push. App Service decides this and sends it on the execution specification.
 */
export const REPOSITORY_WAIT: AiRunV2RepositoryWait = {
  limitMs: 2 * 60_000,
  retryMs: 5_000,
};
