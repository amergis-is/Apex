-- Up Migration
-- Personal scratch to-dos on Agent Home: private per user and project.

CREATE TABLE IF NOT EXISTS home_todos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES app_users(oid) ON DELETE CASCADE,
  project TEXT NOT NULL,
  title TEXT NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT home_todos_title_not_blank CHECK (length(btrim(title)) > 0)
);

CREATE INDEX IF NOT EXISTS idx_home_todos_user_project ON home_todos (user_id, project);

-- Down Migration
DROP INDEX IF EXISTS idx_home_todos_user_project;
DROP TABLE IF EXISTS home_todos;