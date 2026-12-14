-- Up Migration: Insert the copy-interview-link feature flag (off).
-- When on, the Interview header shows Copy interview link for the author.
-- The flag does not change who can open a copied link.
-- Cleanup: keep the button after two stable sprints at full rollout.
-- Idempotent — safe to re-run.

INSERT INTO feature_flags (key, description, enabled, lifecycle, cleanup_ready, created_by)
VALUES (
  'copy-interview-link',
  'Shows Copy interview link in the Interview header for the author. The flag hides only the button.',
  false,
  'active',
  false,
  NULL
)
ON CONFLICT (key) DO NOTHING;

-- Down Migration

DELETE FROM feature_flag_rules
WHERE flag_id = (SELECT id FROM feature_flags WHERE key = 'copy-interview-link');

DELETE FROM feature_flags WHERE key = 'copy-interview-link';
