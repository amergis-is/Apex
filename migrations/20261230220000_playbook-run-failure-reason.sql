-- Up Migration
-- Why a run failed. Before this, the reason went only to the server log.
ALTER TABLE playbook_runs ADD COLUMN failure_reason text;

-- Down Migration
ALTER TABLE playbook_runs DROP COLUMN IF EXISTS failure_reason;
