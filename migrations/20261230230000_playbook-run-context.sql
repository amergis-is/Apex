-- Up Migration
-- Notes that the agent steps of one run share, and a measurement row for each finished agent step.
-- Flag cleanup: keep the enabled branch and remove the flag after two stable sprints at full rollout.

CREATE TABLE playbook_run_contexts (
  run_id uuid PRIMARY KEY REFERENCES playbook_runs(id) ON DELETE CASCADE,
  -- One commit for each repository, keyed by provider and repository. Empty when there is none.
  repository_pins jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- What each finished agent step reported, keyed by step id.
  entries jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playbook_run_contexts_pins_check CHECK (jsonb_typeof(repository_pins) = 'object'),
  CONSTRAINT playbook_run_contexts_entries_check CHECK (jsonb_typeof(entries) = 'object')
);

-- Written with the flag on or off, so the two can be compared.
CREATE TABLE playbook_step_metrics (
  step_run_id uuid PRIMARY KEY REFERENCES playbook_step_runs(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES playbook_runs(id) ON DELETE CASCADE,
  -- Null when the step received no notes because the flag is off or the step sets no mode.
  context_mode text,
  context_chars integer NOT NULL DEFAULT 0,
  context_omitted jsonb NOT NULL DEFAULT '[]'::jsonb,
  files_read jsonb NOT NULL DEFAULT '[]'::jsonb,
  files_read_before integer NOT NULL DEFAULT 0,
  agent_ms bigint NOT NULL DEFAULT 0,
  -- Null until the step finishes and Apex has read its result.
  collected_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playbook_step_metrics_mode_check CHECK (context_mode IN ('brief', 'fresh')),
  CONSTRAINT playbook_step_metrics_omitted_check CHECK (jsonb_typeof(context_omitted) = 'array'),
  CONSTRAINT playbook_step_metrics_files_check CHECK (jsonb_typeof(files_read) = 'array')
);

CREATE INDEX idx_playbook_step_metrics_run ON playbook_step_metrics (run_id);

INSERT INTO feature_flags (key, description, enabled, lifecycle, cleanup_ready, created_by)
VALUES (
  'playbook-run-context',
  'Agent steps of one Playbook run share notes and read one pinned commit per repository. Authors choose Brief or Fresh for each step. Applies to runs that start while it is on. Target by user, project, or group.',
  false,
  'active',
  false,
  NULL
)
ON CONFLICT (key) DO NOTHING;

-- Down Migration

DELETE FROM feature_flag_rules
WHERE flag_id = (SELECT id FROM feature_flags WHERE key = 'playbook-run-context');

DELETE FROM feature_flags WHERE key = 'playbook-run-context';

DROP TABLE IF EXISTS playbook_step_metrics;
DROP TABLE IF EXISTS playbook_run_contexts;
