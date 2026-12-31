/**
 * Starts the same Cloud Agent run My Work starts, then waits until it finishes.
 */
import { eq } from 'drizzle-orm';
import { db } from '../../db/drizzle';
import { appUsers } from '../../db/schema';
import type { CloudAgentStepConfig } from '../../../shared/types/playbook';
import { MY_WORK_CLOUD_AGENT_FLAG } from '../../../shared/types/featureFlags';
import { AzureDevOpsService } from '../azureDevOps';
import { getGitHubIssueCloudTarget } from '../cloudAgentDeliverySettings';
import {
  CloudAgentConflictError,
  CloudAgentEligibilityError,
  evaluateCloudAgentEligibility,
  startCloudAgentRun,
} from '../cloudAgentService';
import { isFeatureEnabled } from '../featureFlagService';
import { getSkillConfig } from '../projectSettingsService';
import { isSuperAdminEmail } from '../../utils/superAdmin';
import { parseStepInput } from './descriptorValidation';
import { resolveDeadlineMs } from './registry';
import {
  suspendStepRun,
  type PlaybookStepExecutionContext,
  type PlaybookStepOutcome,
} from './stepRuns';
import { PlaybookStepBlockedError } from './stepBlocked';
import { RECORD_LINK_INSTRUCTION } from './stepLinks';
import { inferWorkItemId, positiveInteger } from './workItemContext';
import type { PlaybookSetupCheckInput } from './setupChecks';
import { executeGitHubIssueCloudAgent } from './githubIssueCloudAgent';

export { ancestorsNearestFirst } from './workItemContext';

const STEP_TYPE = 'cloud-agent';

function deadlineFromNow(deadlineMs: number): string {
  return new Date(Date.now() + deadlineMs).toISOString();
}

/** The same settings the step reads when it runs, checked before the run starts. */
export async function checkCloudAgentSetup({ project, userId, config }: PlaybookSetupCheckInput): Promise<string | null> {
  const flagEnabled = await isFeatureEnabled(MY_WORK_CLOUD_AGENT_FLAG, { project, userId });
  if (config.source === 'github-issue') {
    if (!flagEnabled) return 'Cloud Development is not enabled for this project.';
    return (await getGitHubIssueCloudTarget(project)).error ?? null;
  }
  const settings = await getSkillConfig(project);
  return evaluateCloudAgentEligibility({
    flagEnabled,
    project,
    skillProvider: settings?.skillProvider,
    skillRepo: settings?.skillRepo,
    skillBranch: settings?.skillBranch,
    hasLiveRun: false,
  }).reason ?? null;
}

export async function executeCloudAgentStep(
  context: PlaybookStepExecutionContext,
): Promise<PlaybookStepOutcome> {
  const config = parseStepInput<CloudAgentStepConfig>(STEP_TYPE, context.config);
  const deadlineMs = resolveDeadlineMs(STEP_TYPE, config.deadlineMs);
  try {
    if (config.source === 'github-issue') {
      return await executeGitHubIssueCloudAgent(context, config, deadlineFromNow(deadlineMs));
    }
    const explicitId = positiveInteger(config.workItemId);
    if (!explicitId && config.workItemSource === 'manual') {
      throw new Error(
        'This step is set to a specific work item, but no work item id was entered.',
      );
    }
    const workItemId = explicitId ?? await inferWorkItemId(context);
    if (!workItemId) {
      throw new Error(
        'No work item to work on: no earlier step produced a work item id and the run input has none.',
      );
    }
    let { workItemType, state, tags } = config;
    if (!workItemType || !state) {
      const [item] = await new AzureDevOpsService(context.project).getWorkItemsByIds([workItemId]);
      if (!item) {
        throw new CloudAgentEligibilityError(`Work item ${workItemId} was not found in Azure DevOps.`);
      }
      workItemType ||= item.workItemType;
      state ||= item.state;
      tags ??= item.tags;
    }
    const user = await db.query.appUsers.findFirst({
      where: eq(appUsers.oid, context.initiatorUserId),
      columns: { email: true },
    });
    const started = await startCloudAgentRun({
      userId: context.initiatorUserId,
      project: context.project,
      workItemId,
      ...(config.model?.trim() ? { model: config.model.trim() } : {}),
      // First, because a prompt over the length limit is cut at its end.
      playbookPrompt: [RECORD_LINK_INSTRUCTION, config.prompt?.trim()].filter(Boolean).join('\n\n'),
      isSuperAdmin: Boolean(user?.email && isSuperAdminEmail(user.email)),
      // Apex authors the commits and the pull request. The initiator is added as a reviewer.
      apexAuthored: true,
      autoAddInitiatorAsReviewer: true,
      item: {
        workItemType: workItemType!,
        state: state!,
        tags: tags ?? '',
      },
    });
    const expiresAt = deadlineFromNow(deadlineMs);
    await suspendStepRun({
      stepRunId: context.stepRunId,
      expiresAt,
      agentRunId: started.runId,
      resumeToken: started.sessionId,
    });
    return { kind: 'suspended', expiresAt, agentRunId: started.runId };
  } catch (error) {
    // Both are raised before an agent is saved, so another attempt cannot start a second one.
    if (error instanceof CloudAgentEligibilityError || error instanceof CloudAgentConflictError) {
      throw new PlaybookStepBlockedError(error.message);
    }
    throw error;
  }
}
