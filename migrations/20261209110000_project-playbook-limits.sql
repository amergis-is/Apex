-- Up Migration

-- Per-project Playbook concurrency overrides (Part 4 item #12). A project with no row uses the
-- built-in limits in PLAYBOOK_GUARD_LIMITS. The per-project transitioning cap is not stored here,
-- so database connection use stays at the engine pool budget.
CREATE TABLE project_playbook_limits (
  project text PRIMARY KEY,
  max_active_execution_runs integer NOT NULL DEFAULT 20,
  max_human_waiting_runs integer NOT NULL DEFAULT 100,
  max_queued_runs integer NOT NULL DEFAULT 50,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_playbook_limits_active_range
    CHECK (max_active_execution_runs BETWEEN 1 AND 100),
  CONSTRAINT project_playbook_limits_human_range
    CHECK (max_human_waiting_runs BETWEEN 5 AND 500),
  CONSTRAINT project_playbook_limits_queued_range
    CHECK (max_queued_runs BETWEEN 1 AND 500)
);

-- Down Migration

DROP TABLE IF EXISTS project_playbook_limits;
