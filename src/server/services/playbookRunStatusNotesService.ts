/**
 * Current status notes for a run. A step records its note once, but the system it describes keeps
 * changing: CI often finishes after the step that read it.
 */
import type { PlaybookRunStatusNote } from '../../shared/types/playbook';
import { readPullRequestChecks } from './githubConnectorOperations';
import { getRun } from './playbookRunProjectionService';
import { pullRequestCheckStatus } from './playbookSteps/pullRequestCheckStatus';

/** Null when the run is not in this project. A note that cannot be read is left out, so the recorded one stays. */
export async function getPlaybookRunStatusNotes(
  project: string,
  runId: string,
): Promise<PlaybookRunStatusNote[] | null> {
  const run = await getRun(project, runId);
  if (!run) return null;
  const notes = await Promise.all(run.steps.map(async (step): Promise<PlaybookRunStatusNote | null> => {
    const input = step.inputInline;
    const headSha = step.outputInline?.headSha;
    const pullRequestUrl = (input?.parameters as Record<string, unknown> | undefined)?.pullRequestUrl;
    if (step.status !== 'completed' || input?.integration !== 'github'
      || input.operation !== 'get-pull-request-review-input'
      || typeof headSha !== 'string' || typeof pullRequestUrl !== 'string') return null;
    try {
      const checks = await readPullRequestChecks({ project, pullRequestUrl, headSha });
      const status = checks && pullRequestCheckStatus(checks);
      return status ? { stepRunId: step.id, ...status } : null;
    } catch (error) {
      console.warn(
        `[playbook] could not refresh the CI checks of ${pullRequestUrl}:`,
        error instanceof Error ? error.message : String(error),
      );
      return null;
    }
  }));
  return notes.filter((note): note is PlaybookRunStatusNote => note !== null);
}
