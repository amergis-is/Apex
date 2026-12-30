-- Up Migration

-- How many times Apex retried a step by itself after a temporary problem. A person's Retry sets it
-- back to zero.
ALTER TABLE playbook_step_runs
  ADD COLUMN automatic_retry_count integer NOT NULL DEFAULT 0;

-- Down Migration

ALTER TABLE playbook_step_runs DROP COLUMN IF EXISTS automatic_retry_count;
