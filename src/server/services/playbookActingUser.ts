/**
 * The person a Playbook run acts as.
 *
 * This is the initiator, until a Playbook administrator retries a step that the initiator may no
 * longer run. From then on every step checks and uses the administrator's access. The initiator
 * stays on the run for history.
 */
import { sql } from 'drizzle-orm';
import { playbookRuns } from '../db/schema';

export const actingUserId = sql<string>`coalesce(${playbookRuns.actingUserId}, ${playbookRuns.initiatorUserId})`;
