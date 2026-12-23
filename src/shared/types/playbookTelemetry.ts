/**
 * Live and recent counts per step, for the interactive dashboard canvas (Wave 3, item #11).
 *
 * The keys of `nodes` are step ids from the definition's graphs. Step ids are read across every
 * version of the definition, so a step id that stayed the same across versions shares its counts.
 */
export interface PlaybookNodeTelemetry {
  /** Step runs on this step that are pending or running now. */
  runningCount: number;
  /** Step runs on this step that are parked for a person or for an agent reply. */
  waitingCount: number;
  /** Step runs on this step that finished in the window as completed, failed, or expired. */
  finishedCount: number;
  /** Finished step runs in the window that failed or expired. */
  failedCount: number;
  /** Median wall-clock time of completed step runs in the window, or null when none completed. */
  medianDurationMs: number | null;
  /** Runs with an open step run on this step, newest first. Capped. */
  activeRunIds: string[];
  /** Runs with a failed step run on this step in the window, newest first. Capped. */
  failedRunIds: string[];
}

export interface PlaybookStepTelemetry {
  days: number;
  /** ISO timestamp where the window starts. Open step runs count even when they started before it. */
  windowStart: string;
  nodes: Record<string, PlaybookNodeTelemetry>;
}
