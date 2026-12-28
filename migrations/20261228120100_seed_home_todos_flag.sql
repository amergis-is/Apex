-- Up Migration
-- Register the home to-dos flag with the kill switch off and no targeting rules.

INSERT INTO feature_flags (
  key,
  description,
  enabled,
  lifecycle,
  cleanup_ready,
  created_by
)
VALUES (
  'home-todos',
  'Gates the My to-dos card on Agent Home Chat landing and the home-todos API.',
  false,
  'active',
  false,
  NULL
)
ON CONFLICT (key) DO NOTHING;

-- Down Migration
DO $$ BEGIN
  NULL;
END $$;