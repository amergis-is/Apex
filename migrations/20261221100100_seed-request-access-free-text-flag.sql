-- Up Migration: Insert the request-access-free-text feature flag (off).
-- When on, users send free-text access requests instead of picking projects from a checklist.
-- Targeting note: the project selector page has no selected project, so evaluation uses
-- user-level and "everyone" rules only (rollout: internal users first, then everyone).
-- Cleanup: retain enabled after rollout and remove legacy checklist box, legacy create shape,
-- catalog route, and /me route.
-- Idempotent — safe to re-run.

INSERT INTO feature_flags (key, description, enabled, lifecycle, cleanup_ready, created_by)
VALUES (
  'request-access-free-text',
  'Enables the free-text Request Project Access flow on the project selector page and server create route. Target by user or everyone (no selected project).',
  false,
  'active',
  false,
  NULL
)
ON CONFLICT (key) DO NOTHING;

-- Down Migration

DELETE FROM feature_flag_rules
WHERE flag_id = (SELECT id FROM feature_flags WHERE key = 'request-access-free-text');

DELETE FROM feature_flags WHERE key = 'request-access-free-text';
