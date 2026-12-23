/**
 * The AI overview Apex writes once for each published Playbook version (Item #9). Viewers read the
 * stored text. The overview is never regenerated for that version.
 */

/** Longest tagline shown on cards and in the Showcase. */
export const PLAYBOOK_OVERVIEW_TAGLINE_MAX = 140;

export const PLAYBOOK_OVERVIEW_STATUSES = [
  'generating',
  'ready',
  'failed',
] as const;
export type PlaybookOverviewStatus =
  (typeof PLAYBOOK_OVERVIEW_STATUSES)[number];

export interface PlaybookGeneratedOverview {
  /** One plain-English sentence, at most PLAYBOOK_OVERVIEW_TAGLINE_MAX characters. */
  tagline: string;
  /** Two or three sentences on the business problem the Playbook solves end to end. */
  summary: string;
  /** How the Playbook starts: manual inputs, schedules, and ADO or webhook events. */
  triggersAndInputs: string[];
  /** Skills, MCP servers, deterministic actions, and external systems read or written. */
  capabilitiesUsed: string[];
  /** Human approval checkpoints, approver pools, and the worst-case step bounds. */
  governanceSummary: string;
}

/** The stored overview row for one published version, as the read route returns it. */
export interface PlaybookVersionOverview {
  versionId: string;
  status: PlaybookOverviewStatus;
  /** Set only when status is `ready`. */
  overview: PlaybookGeneratedOverview | null;
  /** Set only when status is `ready`. The Bedrock model that wrote the overview. */
  modelId: string | null;
  /** Set only when status is `ready`. ISO 8601 time. */
  generatedAt: string | null;
}
