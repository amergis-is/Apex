import type { PlaybookNodeTelemetry } from '../../shared/types/playbookTelemetry';
import type { PlaybookNodeBadge } from './playbookCanvasGraph';

/** Share of finished step runs that failed, as a whole percent. Null when nothing finished. */
export function failurePercent(node: PlaybookNodeTelemetry): number | null {
  if (node.finishedCount === 0) return null;
  return Math.round((node.failedCount / node.finishedCount) * 100);
}

/**
 * The chips a step shows on the dashboard canvas. Nothing is shown for a step with no activity, so
 * a quiet playbook looks quiet. Median duration is not a chip. The summary panel shows it.
 */
export function telemetryBadges(
  node: PlaybookNodeTelemetry | undefined,
  days: number
): PlaybookNodeBadge[] {
  if (!node) return [];
  const badges: PlaybookNodeBadge[] = [];
  if (node.runningCount > 0) {
    badges.push({
      key: 'running',
      text: `${node.runningCount} running`,
      tone: 'active',
    });
  }
  if (node.waitingCount > 0) {
    badges.push({
      key: 'waiting',
      text: `${node.waitingCount} in progress`,
      tone: 'waiting',
    });
  }
  const percent = failurePercent(node);
  if (node.failedCount > 0 && percent !== null) {
    badges.push({
      key: 'failures',
      text: `${percent}% fail`,
      tone: 'danger',
      title: `${node.failedCount} of ${node.finishedCount} finished step runs failed in the last ${days} days`,
    });
  }
  return badges;
}
