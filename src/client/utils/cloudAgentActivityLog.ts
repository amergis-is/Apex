import type { CloudAgentActivityEvent } from '../../shared/types/devWorkbench';
import { activityStatusLine } from '../../shared/utils/agentActivity';
import { toolLogTitle } from '../../shared/utils/chatProgressCopy';
import { toolCallKey } from './cloudRunActivityRows';

/** How many activity rows the log keeps. Merged reply chunks count as one row. */
const MAX_EVENTS = 500;

/** A merged reply stays readable without holding the whole token stream. */
const MAX_MERGED_DETAIL = 12_000;

/** Chunks are exact slices of the reply and can end inside a word, so they join as they are. */
function joinStreamText(left: string, right: string): string {
  const joined = `${left}${right}`;
  if (joined.length <= MAX_MERGED_DETAIL) return joined;
  const body = joined.startsWith('…') ? joined.slice(1) : joined;
  return `…${body.slice(-(MAX_MERGED_DETAIL - 1))}`;
}

function canMerge(last: CloudAgentActivityEvent, next: CloudAgentActivityEvent): boolean {
  return (last.kind === 'assistant' || last.kind === 'thinking') && last.kind === next.kind;
}

/**
 * Cursor sends a reply as many small chunks. Keep those chunks as one row so the
 * log shows the sentence, and so the 500-row cap does not drop the rest of the run.
 */
export function appendCloudActivityEvent(
  current: readonly CloudAgentActivityEvent[],
  event: CloudAgentActivityEvent,
): CloudAgentActivityEvent[] {
  const last = current[current.length - 1];
  if (last && canMerge(last, event)) {
    const next = current.slice(0, -1);
    next.push({
      ...last,
      detail: joinStreamText(last.detail ?? '', event.detail ?? ''),
      ...(event.status ? { status: event.status } : {}),
    });
    return next;
  }
  if ((event.kind === 'assistant' || event.kind === 'thinking') && !event.detail?.trim()) return [...current];
  if (event.kind === 'tool') {
    // A call reports its start and its end. The first row for the call shows both.
    const key = toolCallKey(event);
    const index = current.findIndex((row) => row.kind === 'tool' && toolCallKey(row) === key);
    if (index >= 0) {
      const next = [...current];
      const row = current[index];
      // A replayed start must not reopen a call that has ended.
      if (event.status !== 'running') next[index] = { ...row, ...event, id: row.id, target: event.target ?? row.target };
      return next;
    }
  }
  if (current.length < MAX_EVENTS) return [...current, event];
  return [...current.slice(current.length - MAX_EVENTS + 1), event];
}

/** Run states the agent service reports, in words a person can read. */
const RUN_STATE_LABELS: Readonly<Record<string, string>> = {
  CREATING: 'Setting up the agent workspace',
  RUNNING: 'Agent is working',
  FINISHED: 'Agent finished',
  ERROR: 'Agent failed',
  CANCELLED: 'Agent was stopped',
  EXPIRED: 'Agent ran out of time',
};

/** A state code this list does not have, such as `PENDING_REVIEW`, still reads as words. */
function runStateLabel(title: string): string {
  if (RUN_STATE_LABELS[title]) return RUN_STATE_LABELS[title];
  if (!/^[A-Z][A-Z_]+$/.test(title)) return title;
  return `Agent status: ${title.replace(/_/g, ' ').toLowerCase()}`;
}

export function cloudActivityTitle(event: CloudAgentActivityEvent): string {
  if (event.kind === 'tool') return toolLogTitle(event.title);
  return event.kind === 'status' ? runStateLabel(event.title) : event.title;
}

/**
 * One sentence for the open Cloud agent step. The Playbook stays Waiting until
 * the branch and pull request are recorded, which is later than the reply ending.
 */
export function cloudAgentActivityLabel(
  events: readonly CloudAgentActivityEvent[],
): string | null {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index];
    if (event.kind === 'status' && event.status === 'completed') {
      return 'Reply finished. Waiting for the branch and pull request.';
    }
    if (event.kind === 'status' && (event.status === 'failed' || event.status === 'cancelled')) {
      return cloudActivityTitle(event);
    }
    if (event.kind === 'tool') {
      if (event.status === 'failed') return `${toolLogTitle(event.title)} failed`;
      if (event.status === 'completed') continue;
      return activityStatusLine(toolLogTitle(event.title), event.target);
    }
    if (event.kind === 'thinking') return 'Thinking';
    if (event.kind === 'assistant') return 'Writing the reply';
    if (event.kind === 'task' || event.kind === 'status') return cloudActivityTitle(event);
  }
  return null;
}

/** Queued until the first event, Working while the step is still live, Finished once it leaves. */
export function cloudAgentPhaseIndex(eventCount: number, live: boolean): number {
  if (!live) return 2;
  return eventCount === 0 ? 0 : 1;
}
