-- Up Migration
-- The administrator a run acts as after they retried a step that the initiator may no longer run.
-- Null while the run acts as its initiator.
ALTER TABLE playbook_runs
  ADD COLUMN acting_user_id text REFERENCES app_users(oid) ON DELETE RESTRICT;

-- Down Migration
ALTER TABLE playbook_runs DROP COLUMN IF EXISTS acting_user_id;
