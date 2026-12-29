/**
 * Cross-team Playbook Showcase types (Part 4, Item #2).
 *
 * Showcase items expose only sanitized template metadata and aggregated 30-day metrics.
 * Private work-item titles, logs, and other projects' source code are never included.
 */

export const PLAYBOOK_SHOWCASE_MODULES = [
  'prd',
  'releases',
  'prod-support',
  'work-board',
  'code-review',
] as const;

export type PlaybookShowcaseModule = (typeof PLAYBOOK_SHOWCASE_MODULES)[number];

export const PLAYBOOK_SHOWCASE_MODULE_LABELS: Record<PlaybookShowcaseModule, string> = {
  prd: 'PRD & Specs',
  releases: 'Releases',
  'prod-support': 'Prod Support & Triage',
  'work-board': 'Work Board',
  'code-review': 'Code Review',
};

export interface PlaybookShowcaseItem {
  templateKey: string;
  name: string;
  tagline: string;
  summary: string;
  moduleTags: PlaybookShowcaseModule[];
  stepCount: number;
  capabilityChips: string[];
  projectsUsingCount: number;
  runsLast30Days: number;
  successRate30d: number | null;
  medianDurationSeconds: number | null;
}
