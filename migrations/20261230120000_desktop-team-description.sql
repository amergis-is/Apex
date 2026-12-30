-- Up Migration: Short plain-language description of a desktop team.
-- Desktop users see it under the team name before they ask to join.
-- Idempotent — safe to re-run.

ALTER TABLE desktop_team_bundles
  ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';

-- Down Migration

ALTER TABLE desktop_team_bundles DROP COLUMN IF EXISTS description;
