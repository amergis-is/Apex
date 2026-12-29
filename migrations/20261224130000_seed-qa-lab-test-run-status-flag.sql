-- Up Migration: Insert the qa-lab-test-run-status feature flag (off).
-- When on, QA Lab shows each test case's Azure DevOps run status, lets QA pause,
-- resume, and repeat runs, and publishes new Test Cases in the Ready state.
-- Cleanup: keep the behavior after two stable sprints at full rollout.
-- Idempotent — safe to re-run.

INSERT INTO feature_flags (key, description, enabled, lifecycle, cleanup_ready, created_by)
VALUES (
  'qa-lab-test-run-status',
  'Shows test run status in QA Lab, lets QA pause, resume, and repeat runs, and publishes new Test Cases as Ready.',
  false,
  'active',
  false,
  NULL
)
ON CONFLICT (key) DO NOTHING;

-- Down Migration

DELETE FROM feature_flag_rules
WHERE flag_id = (SELECT id FROM feature_flags WHERE key = 'qa-lab-test-run-status');

DELETE FROM feature_flags WHERE key = 'qa-lab-test-run-status';
