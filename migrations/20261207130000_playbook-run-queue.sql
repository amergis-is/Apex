-- Up Migration

-- Burst admission queue. A start that finds the project at capacity is accepted as `queued` and
-- started later in FIFO order, instead of failing with active-run-cap.
ALTER TABLE playbook_runs
  DROP CONSTRAINT IF EXISTS playbook_runs_status_check;

ALTER TABLE playbook_runs
  ADD CONSTRAINT playbook_runs_status_check CHECK (
    status IN ('queued', 'running', 'suspended', 'completed', 'cancelled', 'failed', 'expired')
  );

ALTER TABLE playbook_runs
  ADD COLUMN queued_at timestamptz;

ALTER TABLE playbook_runs
  ADD CONSTRAINT playbook_runs_queued_at_check CHECK (
    (status = 'queued') = (queued_at IS NOT NULL)
  );

CREATE INDEX idx_playbook_runs_project_queue
  ON playbook_runs (project, queued_at, id)
  WHERE status = 'queued';

-- Down Migration

-- Queued runs have no step rows yet, so they cannot be kept under the old status set.
-- Cancel them so the old check constraint accepts every remaining row.
UPDATE playbook_runs
SET status = 'cancelled',
    queued_at = NULL,
    completed_at = now(),
    updated_at = now()
WHERE status = 'queued';

DROP INDEX IF EXISTS idx_playbook_runs_project_queue;

ALTER TABLE playbook_runs
  DROP CONSTRAINT IF EXISTS playbook_runs_queued_at_check;

ALTER TABLE playbook_runs
  DROP COLUMN IF EXISTS queued_at;

ALTER TABLE playbook_runs
  DROP CONSTRAINT IF EXISTS playbook_runs_status_check;

ALTER TABLE playbook_runs
  ADD CONSTRAINT playbook_runs_status_check CHECK (
    status IN ('running', 'suspended', 'completed', 'cancelled', 'failed', 'expired')
  );
