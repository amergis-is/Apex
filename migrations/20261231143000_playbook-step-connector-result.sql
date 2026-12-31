-- Up Migration
-- The response of the integration operation that an agent step ran before its agent started.
ALTER TABLE playbook_step_runs ADD COLUMN connector_result jsonb;

-- Down Migration
ALTER TABLE playbook_step_runs DROP COLUMN IF EXISTS connector_result;
