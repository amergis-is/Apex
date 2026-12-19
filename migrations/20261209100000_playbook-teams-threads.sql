-- Up Migration

-- The Teams message that asked a person to chat with an interactive Agent task (Part 4 item #4).
-- A text reply to that message, or the person's only open chat, is sent to the step's agent thread.
CREATE TABLE playbook_teams_threads (
  teams_activity_id text PRIMARY KEY,
  conversation_id text NOT NULL,
  user_oid text NOT NULL,
  run_id uuid NOT NULL REFERENCES playbook_runs(id) ON DELETE CASCADE,
  step_run_id uuid NOT NULL REFERENCES playbook_step_runs(id) ON DELETE CASCADE,
  chat_thread_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_playbook_teams_threads_user ON playbook_teams_threads (user_oid);
CREATE INDEX idx_playbook_teams_threads_step ON playbook_teams_threads (step_run_id);

-- Down Migration

DROP TABLE IF EXISTS playbook_teams_threads;
