-- Up Migration
-- Every Playbook run has a run context, so nothing reads this flag.
DELETE FROM feature_flag_rules
WHERE flag_id = (SELECT id FROM feature_flags WHERE key = 'playbook-run-context');
DELETE FROM feature_flags WHERE key = 'playbook-run-context';

-- Down Migration
INSERT INTO feature_flags (key, description, enabled, lifecycle, cleanup_ready, created_by)
VALUES (
  'playbook-run-context',
  'Agent steps of one Playbook run share notes and read one pinned commit per repository.',
  false, 'active', false, NULL
)
ON CONFLICT (key) DO NOTHING;
