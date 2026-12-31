import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '../../db/drizzle';
import { playbookStepRuns as steps } from '../../db/schema';

const connector = 'connector';
const agent = 'cursor-agent';
const issueSet = { integration: 'github', operation: 'create-issue-set' };

/** A step that publishes an issue set: a connector, or an agent step that runs it before its agent. */
export function isIssueSet(stepType: string, config?: Record<string, unknown> | null) {
  const operation = stepType === connector ? config
    : stepType === agent ? config?.connectorOperation as Record<string, unknown> | undefined
      : undefined;
  return operation?.integration === issueSet.integration && operation.operation === issueSet.operation;
}

export function issueSetRowPredicate() {
  return or(
    and(eq(steps.stepType, connector), sql`${steps.inputInline} @> ${JSON.stringify(issueSet)}::jsonb`),
    and(eq(steps.stepType, agent), sql`${steps.inputInline} @> ${JSON.stringify({ connectorOperation: issueSet })}::jsonb`),
  );
}

// These steps use resume_token for a publishing attempt. Retry clears it, not the receipts. An agent
// step also clears it when it starts to wait for its agent, because its publishing is then over.
const attempt = new AsyncLocalStorage<{ id: string; token: string }>();
const renewal = sql`now() + interval '2 minutes'`;

/** A worker returning after its lease was taken cannot publish a child or change the winner's status. */
export function issueSetOwnerWhere(id: string) {
  const owner = attempt.getStore();
  return owner?.id === id ? eq(steps.resumeToken, owner.token) : undefined;
}

export async function executeIssueSetOnce<T>(
  id: string, execute: (completed: boolean, stillOwns: () => Promise<boolean>) => Promise<T>,
): Promise<T | null> {
  const token = randomUUID();
  const [claimed] = await db.update(steps).set({ resumeToken: token, expiresAt: renewal })
    .where(and(eq(steps.id, id), inArray(steps.status, ['running', 'completed']),
      or(isNull(steps.resumeToken), sql`${steps.expiresAt} <= now()`)))
    .returning({ status: steps.status });
  if (!claimed) return null;
  const owned = and(eq(steps.id, id), eq(steps.resumeToken, token), inArray(steps.status, ['running', 'completed']));
  const heartbeat = setInterval(() => {
    void db.update(steps).set({ expiresAt: renewal })
      .where(owned)
      .catch(error => console.warn('[playbook] Could not renew issue publication:', error));
  }, 30_000);
  heartbeat.unref();
  try {
    // Keep ownership through the engine resume, not just the POST: a second worker observing
    // the completed step must not also start its successor.
    const stillOwns = async () => !!(await db.select({ id: steps.id }).from(steps).where(
      and(eq(steps.id, id), eq(steps.resumeToken, token), inArray(steps.status, ['running', 'completed', 'failed', 'failed_retryable'])),
    ))[0];
    return await attempt.run({ id, token }, () => execute(claimed.status === 'completed', stillOwns));
  } finally {
    clearInterval(heartbeat);
  }
}
