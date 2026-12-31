/**
 * Runs one operation of a connector integration for the run's project.
 *
 * An operation with a handler calls the system and keeps the response, as text, in `result`.
 * An operation marked `recordsOnly` in the catalog has no handler yet: the step records the
 * choice and calls nothing, as it always did.
 */
import {
  playbookConnectorOperation,
  type PlaybookConnectorResult,
} from '../../../shared/types/playbookConnectors';
import { playbookConnectorHandler } from '../playbookConnectorHandlers';
import { RetryableIssueSetError } from '../githubIssueSet';
import {
  missingOperationFields,
  publishesIssueSet,
  runConnectorOperation,
  type ConnectorOperationConfig,
} from './connectorOperation';
import { parseStepInput, parseStepOutput } from './descriptorValidation';
import { APPROVAL_GATE_DEADLINE_MS } from './registry';
import { PlaybookStepBlockedError } from './stepBlocked';
import {
  completeStepRun,
  deadlineFromNow,
  failStepRun,
  failStepRunForHuman,
  getStepRun,
  type PlaybookStepExecutionContext,
  type PlaybookStepOutcome,
} from './stepRuns';

const STEP_TYPE = 'connector';

async function failWith(context: PlaybookStepExecutionContext, reason: string): Promise<never> {
  await failStepRun({ stepRunId: context.stepRunId, reason });
  throw new Error(reason);
}

async function parkIssuePublish(stepRunId: string, reason: string): Promise<PlaybookStepOutcome> {
  if (!(await failStepRunForHuman({ stepRunId, reason }))) {
    // The final step-row update itself can have succeeded before its response was lost.
    const step = await getStepRun(stepRunId);
    if (step?.status === 'completed') return { kind: 'completed' };
    if (step?.status !== 'failed_retryable') throw new Error(reason);
  }
  return { kind: 'suspended', expiresAt: deadlineFromNow(APPROVAL_GATE_DEADLINE_MS) };
}

export async function executeConnectorStep(
  context: PlaybookStepExecutionContext,
): Promise<PlaybookStepOutcome> {
  const config = parseStepInput<ConnectorOperationConfig>(STEP_TYPE, context.config);
  const operation = playbookConnectorOperation(config.integration, config.operation);
  if (!operation) {
    return failWith(
      context,
      `Connector "${context.stepId}" names operation "${config.operation}" which ${config.integration} does not offer.`,
    );
  }

  const handler = operation.recordsOnly ? undefined : playbookConnectorHandler(config.integration, config.operation);
  const publishesIssues = publishesIssueSet(config);
  let response: PlaybookConnectorResult = {};
  if (!operation.recordsOnly && !handler) {
    return failWith(
      context,
      `Connector "${context.stepId}" cannot run ${config.integration} ${config.operation}: the server has no handler for it.`,
    );
  }

  if (handler) {
    const missing = missingOperationFields(operation, config.parameters ?? {});
    if (missing.length > 0) {
      return failWith(context, `Connector "${context.stepId}" needs ${missing.join(', ')}.`);
    }
    try {
      response = await runConnectorOperation({
        project: context.project,
        initiatorUserId: context.initiatorUserId,
        stepRunId: context.stepRunId,
        config,
        operation,
      });
    } catch (error) {
      if (publishesIssues && error instanceof RetryableIssueSetError) {
        return parkIssuePublish(context.stepRunId, error.message);
      }
      const reason = `Connector "${context.stepId}" failed: ${error instanceof Error ? error.message : String(error)}`;
      if (operation.access === 'read') throw new PlaybookStepBlockedError(reason);
      return failWith(context, reason);
    }
  }

  const output = parseStepOutput(STEP_TYPE, {
    integration: config.integration,
    operation: config.operation,
    ...(config.parameters ? { parameters: config.parameters } : {}),
    ...response,
    recordedAt: new Date().toISOString(),
  });
  try {
    await completeStepRun({ stepRunId: context.stepRunId, output });
  } catch (error) {
    if (!publishesIssues) throw error;
    return parkIssuePublish(context.stepRunId, `Could not save published issue links: ${error instanceof Error ? error.message : String(error)}`);
  }
  return { kind: 'completed', output };
}
