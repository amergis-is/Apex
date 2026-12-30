/**
 * The live log of a cloud agent that a Playbook step started.
 *
 * Access comes from the Playbook run: the caller has checked the viewer's permission in `project`,
 * and the step must belong to a run in that project. The My Work route stays limited to the author
 * of the session.
 */
import type { CloudAgentActivityEvent } from '../../shared/types/devWorkbench';
import { streamCloudAgentRunActivity } from './cloudAgentService';
import { getRun } from './playbookRunProjectionService';

export async function getPlaybookCloudAgentActivityStream(input: {
  project: string;
  runId: string;
  stepRunId: string;
}): Promise<AsyncIterable<CloudAgentActivityEvent>> {
  const run = await getRun(input.project, input.runId);
  const step = run?.steps.find((candidate) => candidate.id === input.stepRunId);
  if (!step || step.stepType !== 'cloud-agent' || !step.agentRunId) {
    throw Object.assign(new Error('No such cloud agent step in this project.'), { status: 404 });
  }
  return streamCloudAgentRunActivity(step.agentRunId, input.project);
}
