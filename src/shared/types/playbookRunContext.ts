/**
 * The notes that agent steps of one Playbook run share (flag `playbook-run-context`).
 *
 * The notes are generic. They hold what any agent step can report, and nothing that belongs to one
 * template, step id, or integration.
 */
export const PLAYBOOK_RUN_CONTEXT_FLAG = 'playbook-run-context';

/** `brief` attaches the notes. `fresh` attaches only the sections the author selects. */
export const PLAYBOOK_RUN_CONTEXT_MODES = ['brief', 'fresh'] as const;
export type PlaybookRunContextMode = (typeof PLAYBOOK_RUN_CONTEXT_MODES)[number];

/** In the order they go into a prompt, so the last ones are left out first when space runs out. */
export const PLAYBOOK_RUN_CONTEXT_SECTIONS = [
  'repositories',
  'decisions',
  'openQuestions',
  'facts',
  'testCommands',
  'files',
] as const;
export type PlaybookRunContextSection = (typeof PLAYBOOK_RUN_CONTEXT_SECTIONS)[number];

/** One repository of the run. `sha` is missing when the commit could not be read yet. */
export interface PlaybookRepositoryPinRecord {
  provider: 'ado' | 'github';
  repo: string;
  branch: string;
  sha?: string;
  /** Set when the configured branch does not exist and the default branch is read. */
  note?: string;
}

export interface PlaybookRunContextOmission {
  section: PlaybookRunContextSection;
  count: number;
  /** Short labels of the first items left out. */
  items: string[];
}

export interface PlaybookRunContextFact {
  text: string;
  source: string;
}

export interface PlaybookRunContextReport {
  facts: PlaybookRunContextFact[];
  decisions: string[];
  testCommands: string[];
  openQuestions: string[];
  /** Open questions of earlier steps that this step answered, with the same text. */
  answeredQuestions: string[];
}

export interface PlaybookRunContextEntry extends PlaybookRunContextReport {
  title: string;
  completedAt: string;
  files: string[];
  /** The repository the files belong to, as in the pin key. Missing when the project has none. */
  repositoryKey?: string;
  /**
   * `not-requested` marks a step that has no Brief or Fresh value. The other values say what became
   * of the block that Apex asked for.
   */
  report: 'received' | 'missing' | 'invalid' | 'unreadable' | 'not-requested';
  /** Items above the storage limit of one step. */
  omitted: PlaybookRunContextOmission[];
}

/** One agent step in `GET /api/playbooks/runs/:runId/measurements`. */
export interface PlaybookStepMeasurement {
  stepRunId: string;
  stepId: string;
  contextMode: PlaybookRunContextMode | null;
  contextChars: number;
  contextOmitted: PlaybookRunContextOmission[];
  filesRead: number;
  /** Files that an earlier step of the run had already read. */
  filesReadBefore: number;
  agentMs: number;
  costUsd: number;
  costStatus: 'known' | 'estimated' | 'unknown';
}

export interface PlaybookRunMeasurements {
  runContextEnabled: boolean;
  repositories: PlaybookRepositoryPinRecord[];
  steps: PlaybookStepMeasurement[];
}
