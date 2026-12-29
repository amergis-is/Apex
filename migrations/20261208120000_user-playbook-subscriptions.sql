-- Up Migration

-- A user's watch or mute setting for one Playbook (Part 4 item #5, layer 2). A missing row means
-- watching. `muted` hides Run Updates for that Playbook. Action Required notices always reach the user.
CREATE TABLE user_playbook_subscriptions (
  user_id text NOT NULL,
  definition_id uuid NOT NULL REFERENCES playbook_definitions(id) ON DELETE CASCADE,
  mode text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, definition_id),
  CONSTRAINT user_playbook_subscriptions_mode_check CHECK (mode IN ('watching', 'muted'))
);

-- Down Migration

DROP TABLE IF EXISTS user_playbook_subscriptions;
