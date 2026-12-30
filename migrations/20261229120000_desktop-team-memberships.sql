-- Up Migration: Desktop team join requests and team rules.
-- One row per user and team holds the current join status. Approved rows let
-- the desktop app download the team's repositories through Apex.
-- Idempotent — safe to re-run.

ALTER TABLE desktop_team_bundles
  ADD COLUMN IF NOT EXISTS rules text NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS desktop_team_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id uuid NOT NULL REFERENCES desktop_team_bundles(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES app_users(oid) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by text,
  reviewed_at timestamptz,
  CONSTRAINT uq_desktop_team_memberships_team_user UNIQUE (team_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_desktop_team_memberships_user
  ON desktop_team_memberships (user_id);
CREATE INDEX IF NOT EXISTS idx_desktop_team_memberships_status
  ON desktop_team_memberships (status);

-- Down Migration

DROP TABLE IF EXISTS desktop_team_memberships;
ALTER TABLE desktop_team_bundles DROP COLUMN IF EXISTS rules;
