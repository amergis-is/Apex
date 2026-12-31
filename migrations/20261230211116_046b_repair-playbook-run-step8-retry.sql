-- Up Migration
-- One-off repair (prod, 2026-12-30): run 3fc593da-b22b-4f74-86aa-bb7dcc993dc1 failed at the
-- cloud-agent "deliver" step because the my-work-cloud-agent flag was off for project Apex.
-- The flag is now on and the delivery target is set, but the adapter parked the step as
-- terminal "failed", so the run page shows no Retry action. Move the step to failed_retryable
-- and the run to suspended -- the same parked state failStepRunForHuman writes -- so the
-- initiator or a Playbook admin can use the normal Retry action.
UPDATE playbook_step_runs
SET status = 'failed_retryable'
WHERE id = '4ae34f38-1918-415a-a24f-0e1723a803bb'
  AND run_id = '3fc593da-b22b-4f74-86aa-bb7dcc993dc1'
  AND status = 'failed';

UPDATE playbook_runs
SET status = 'suspended', completed_at = NULL, updated_at = now()
WHERE id = '3fc593da-b22b-4f74-86aa-bb7dcc993dc1'
  AND status = 'failed';

-- Down Migration
-- No-op by design: one-off production data repair. Reverse manually if the retry must be undone.
