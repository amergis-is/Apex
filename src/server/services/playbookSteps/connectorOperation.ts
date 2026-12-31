/**
 * Runs one integration operation and keeps the typed parts of its response. The connector step and
 * the agent step that has a `connectorOperation` both use it.
 */
import type {
  PlaybookConnectorOperation,
  PlaybookConnectorResult,
} from '../../../shared/types/playbookConnectors';
import { gitHubIssueSetOutput } from '../githubIssueSet';
import { playbookConnectorHandler } from '../playbookConnectorHandlers';
import { pullRequestCheckStatus } from './pullRequestCheckStatus';
import { connectorResponseLinks } from './stepLinks';

/** Largest `result` a step keeps. A step output is stored in the run row. */
export const PLAYBOOK_CONNECTOR_RESULT_LIMIT = 100_000;

export interface ConnectorOperationConfig {
  integration: string;
  operation: string;
  parameters?: Record<string, string>;
}

function capResult(text: string): { result: string; truncated: boolean } {
  if (text.length <= PLAYBOOK_CONNECTOR_RESULT_LIMIT) return { result: text, truncated: false };
  const marker = '\n[Result cut to the size limit.]';
  return {
    result: text.slice(0, PLAYBOOK_CONNECTOR_RESULT_LIMIT - marker.length) + marker,
    truncated: true,
  };
}

/** The commit a response describes, or undefined when it names none. Later steps bind it as `headSha`. */
function responseHeadSha(text: string): string | undefined {
  try {
    const headSha = (JSON.parse(text) as { headSha?: unknown } | null)?.headSha;
    return typeof headSha === 'string' ? headSha : undefined;
  } catch {
    return undefined;
  }
}

/** The labels of the required fields that have no value. */
export function missingOperationFields(
  operation: PlaybookConnectorOperation,
  parameters: Record<string, string>,
): string[] {
  return operation.fields
    .filter((field) => field.required && !parameters[field.key]?.trim())
    .map((field) => field.label);
}

export function publishesIssueSet(config: ConnectorOperationConfig): boolean {
  return config.integration === 'github' && config.operation === 'create-issue-set';
}

/** The caller has checked the permissions and the approval. An error from the integration is thrown. */
export async function runConnectorOperation(input: {
  project: string;
  initiatorUserId: string;
  stepRunId: string;
  config: ConnectorOperationConfig;
  operation: PlaybookConnectorOperation;
}): Promise<PlaybookConnectorResult> {
  const { config, operation } = input;
  const handler = playbookConnectorHandler(config.integration, config.operation);
  if (!handler) throw new Error(`The server has no handler for ${config.integration} ${config.operation}.`);
  const publishesIssues = publishesIssueSet(config);
  const text = await handler({
    project: input.project,
    initiatorUserId: input.initiatorUserId,
    parameters: config.parameters ?? {},
    ...(publishesIssues ? { stepRunId: input.stepRunId } : {}),
  });
  const issueFields = publishesIssues ? gitHubIssueSetOutput.parse(JSON.parse(text)) : {};
  const links = connectorResponseLinks(text, operation);
  const headSha = responseHeadSha(text);
  const checks = config.integration === 'github' && config.operation === 'get-pull-request-review-input'
    ? pullRequestCheckStatus((JSON.parse(text) as { checksSummary?: unknown }).checksSummary)
    : null;
  return {
    ...issueFields,
    ...(links.length > 0 ? { links } : {}),
    ...(headSha !== undefined ? { headSha } : {}),
    ...(checks?.text ? { statusNote: checks.text, statusAttention: checks.attention } : {}),
    ...capResult(text),
  };
}
