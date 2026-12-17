-- Up Migration

-- Per-playbook lifecycle notification rules (Part 4 item #5, layer 1). One row is one rule: an
-- event, a recipient, and the channels to use. A definition with no rows sends nothing new, so
-- existing runs behave exactly as before until an author saves a rule.
CREATE TABLE playbook_notification_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  definition_id uuid NOT NULL REFERENCES playbook_definitions(id) ON DELETE CASCADE,
  event_kind text NOT NULL,
  recipient_kind text NOT NULL,
  recipient_target text,
  channels jsonb NOT NULL DEFAULT '["in_app","teams"]'::jsonb,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT playbook_notification_rules_event_check CHECK (
    event_kind IN ('gate_waiting', 'run_failed', 'run_expired', 'run_completed')
  ),
  CONSTRAINT playbook_notification_rules_recipient_check CHECK (
    recipient_kind IN ('initiator', 'owner', 'specific_user', 'project_group')
  ),
  CONSTRAINT playbook_notification_rules_target_check CHECK (
    (recipient_kind IN ('initiator', 'owner') AND recipient_target IS NULL)
    OR (recipient_kind IN ('specific_user', 'project_group') AND recipient_target IS NOT NULL)
  ),
  CONSTRAINT playbook_notification_rules_channels_check CHECK (
    jsonb_typeof(channels) = 'array' AND jsonb_array_length(channels) > 0
  )
);

CREATE INDEX idx_playbook_notification_rules_definition
  ON playbook_notification_rules (definition_id, event_kind);

-- Down Migration

DROP TABLE IF EXISTS playbook_notification_rules;
