-- Up Migration: Create desktop_team_bundles for Stage B admin-mapped teams.
-- A Super Admin maps a team display name to one ADO project and repositories.
-- The desktop app reads enabled bundles at sign-in. Idempotent — safe to re-run.

CREATE TABLE IF NOT EXISTS desktop_team_bundles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  display_name text NOT NULL,
  ado_org text NOT NULL,
  ado_project text NOT NULL,
  apex_project text,
  repositories jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_desktop_team_bundles_enabled
  ON desktop_team_bundles (enabled);

-- Down Migration

DROP INDEX IF EXISTS idx_desktop_team_bundles_enabled;
DROP TABLE IF EXISTS desktop_team_bundles;
