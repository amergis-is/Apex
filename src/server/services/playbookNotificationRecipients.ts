/**
 * Who a Playbook notification reaches.
 *
 * The `notify` step and the lifecycle rules both use these lookups, so a group or an owner means
 * the same thing in both places. This module imports only the database and schema. Keep it that
 * way: the step adapters import it, and a heavier import would create a cycle with the registry.
 */
import { and, eq } from 'drizzle-orm';
import { db } from '../db/drizzle';
import {
  appGroupMembers,
  appGroups,
  playbookDefinitions,
  playbookDefinitionVersions,
  playbookRuns,
} from '../db/schema';
import type { PlaybookGraph } from '../../shared/types/playbook';
import { actingUserId } from './playbookActingUser';

export interface PlaybookRunNotificationContext {
  project: string;
  /** The person the run acts as, so a former initiator without access gets no notice. */
  initiatorUserId: string;
  definitionId: string;
  definitionName: string;
  /** The user who created the Playbook definition. */
  ownerUserId: string;
  /** The graph the run started on, for step titles in notice text. */
  graph: PlaybookGraph;
}

export async function loadRunNotificationContext(
  runId: string
): Promise<PlaybookRunNotificationContext | undefined> {
  const rows = await db
    .select({
      project: playbookRuns.project,
      initiatorUserId: actingUserId,
      definitionId: playbookDefinitions.id,
      definitionName: playbookDefinitions.name,
      ownerUserId: playbookDefinitions.createdBy,
      graph: playbookDefinitionVersions.graph,
    })
    .from(playbookRuns)
    .innerJoin(
      playbookDefinitionVersions,
      eq(playbookDefinitionVersions.id, playbookRuns.definitionVersionId)
    )
    .innerJoin(
      playbookDefinitions,
      eq(playbookDefinitions.id, playbookDefinitionVersions.definitionId)
    )
    .where(eq(playbookRuns.id, runId));

  const row = rows[0];
  return row ? { ...row, graph: row.graph as PlaybookGraph } : undefined;
}

/** Members of the named group in one project, with duplicates removed. */
export async function listProjectGroupMemberIds(
  project: string,
  groupName: string
): Promise<string[]> {
  const rows = await db
    .select({ userId: appGroupMembers.userId })
    .from(appGroupMembers)
    .innerJoin(appGroups, eq(appGroups.id, appGroupMembers.groupId))
    .where(and(eq(appGroups.name, groupName), eq(appGroups.project, project)));

  return [...new Set(rows.map((row) => row.userId))];
}
