-- Up Migration
-- User Feedback module (GitHub issue #335).
-- One overall 1 to 5 rating plus an optional comment from the Agent Home prompt.
-- user_feedback_prompt_events records shown, dismissed, and submitted. It drives
-- the 30-day rule and the response rate. Feedback has no link to backlog tables.
-- Records stay until the user row is deleted (cascade on app_users.oid).

CREATE TABLE user_feedback_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES app_users (oid) ON DELETE CASCADE,
  rating SMALLINT NOT NULL,
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_feedback_responses_rating_check CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT user_feedback_responses_comment_length_check CHECK (comment IS NULL OR char_length(comment) <= 2000)
);

CREATE INDEX idx_user_feedback_responses_created
  ON user_feedback_responses (created_at);

CREATE INDEX idx_user_feedback_responses_rating_created
  ON user_feedback_responses (rating, created_at);

CREATE INDEX idx_user_feedback_responses_user_created
  ON user_feedback_responses (user_id, created_at);

CREATE TABLE user_feedback_prompt_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES app_users (oid) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT user_feedback_prompt_events_type_check CHECK (event_type IN ('shown', 'dismissed', 'submitted'))
);

CREATE INDEX idx_user_feedback_prompt_events_user_type_created
  ON user_feedback_prompt_events (user_id, event_type, created_at);

-- Feature flag (off). Turn it on in Platform Admin > Feature Flags and add one
-- rule of type "everyone" for the all-users rollout.
-- Cleanup: keep the prompt and the admin tab after two stable sprints at full rollout.
-- Idempotent — safe to re-run.
INSERT INTO feature_flags (key, description, enabled, lifecycle, cleanup_ready, created_by)
VALUES (
  'user-feedback',
  'Shows the proactive feedback prompt on Agent Home and the User Feedback tab in Platform Admin.',
  false,
  'active',
  false,
  NULL
)
ON CONFLICT (key) DO NOTHING;

-- Down Migration

DELETE FROM feature_flag_rules
WHERE flag_id = (SELECT id FROM feature_flags WHERE key = 'user-feedback');

DELETE FROM feature_flags WHERE key = 'user-feedback';

DROP TABLE IF EXISTS user_feedback_prompt_events;

DROP TABLE IF EXISTS user_feedback_responses;
