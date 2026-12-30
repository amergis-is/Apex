/**
 * Scorecard files of a cursor-agent step that ran on the V2 document lane.
 *
 * A V2 run's outputs live in its artifact manifest, not on this instance's disk; the document
 * harvest copies them later and only into a scratch folder, so the Playbook reads Blob directly.
 */
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/drizzle';
import { agentRunEvents, agentRuns, aiRunAttempts } from '../../db/schema';
import { createArtifactReader } from '../aiRunV2/artifactReader';

const V2_SCORECARD_JSON_PATH = 'output/review-scorecard.json';
const V2_SCORECARD_MD_PATH = 'output/review-scorecard.md';
const V2_AGENT_REPLY_PATH = 'output/agent-reply.md';

export type StepScorecardFiles = {
  scorecard: string | null;
  reportMd: string | null;
  /** The agent's last reply. Null when the run saved none. */
  reply?: string | null;
};

/**
 * The reply of a run on the interactive runtime. That runtime writes no reply artifact: it saves the
 * reply as a `message` event of the run and as a chat message before the run is marked completed.
 * Returns undefined when the run used another runtime. `text` is null when the run sent no reply.
 */
export async function readInteractiveRunReply(
  agentRunId: string,
): Promise<{ text: string | null } | undefined> {
  const [run] = await db
    .select({ transportVersion: agentRuns.transportVersion })
    .from(agentRuns)
    .where(eq(agentRuns.id, agentRunId))
    .limit(1);
  if (run?.transportVersion !== 'dapr-actor-v2') return undefined;

  const [row] = await db
    .select({ text: sql<string | null>`${agentRunEvents.event} -> 'message' ->> 'text'` })
    .from(agentRunEvents)
    .where(and(
      eq(agentRunEvents.runId, agentRunId),
      sql`${agentRunEvents.event} ->> 'type' = 'message'`,
      sql`${agentRunEvents.event} -> 'message' ->> 'role' = 'agent'`,
    ))
    .orderBy(desc(agentRunEvents.eventTimestamp), desc(agentRunEvents.sequence))
    .limit(1);
  return { text: row?.text?.trim() || null };
}

/** Returns undefined when the agent run has no V2 attempt, i.e. it ran on the V1 path. */
export async function readV2ScorecardFiles(
  agentRunId: string,
): Promise<StepScorecardFiles | undefined> {
  const [attempt] = await db
    .select({ manifestRef: aiRunAttempts.manifestRef })
    .from(aiRunAttempts)
    .where(eq(aiRunAttempts.runId, agentRunId))
    .orderBy(desc(aiRunAttempts.attemptNumber))
    .limit(1);
  if (!attempt) return undefined;
  if (!attempt.manifestRef) return { scorecard: null, reportMd: null };

  const artifacts = createArtifactReader();
  const manifest = await artifacts.readManifest(attempt.manifestRef);
  const read = async (path: string): Promise<string | null> =>
    manifest.files.some((file) => file.path === path)
      ? artifacts.readText(manifest, path)
      : null;
  const reply = await read(V2_AGENT_REPLY_PATH);
  return {
    scorecard: await read(V2_SCORECARD_JSON_PATH),
    reportMd: (await read(V2_SCORECARD_MD_PATH)) ?? reply,
    reply,
  };
}
