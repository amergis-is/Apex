-- Up Migration

ALTER TABLE project_access_requests
  ADD COLUMN request_reason TEXT;

ALTER TABLE project_access_requests
  ALTER COLUMN project DROP NOT NULL;

ALTER TABLE project_access_requests
  ADD CONSTRAINT project_access_requests_reason_length_check
  CHECK (request_reason IS NULL OR char_length(request_reason) BETWEEN 1 AND 500);

ALTER TABLE project_access_requests
  ADD CONSTRAINT project_access_requests_project_or_reason_check
  CHECK (project IS NOT NULL OR request_reason IS NOT NULL);

DROP INDEX IF EXISTS idx_project_access_requests_pending_unique;

CREATE UNIQUE INDEX idx_project_access_requests_pending_unique
  ON project_access_requests(user_id, lower(project))
  WHERE status = 'pending' AND project IS NOT NULL;

-- Down Migration

DROP INDEX IF EXISTS idx_project_access_requests_pending_unique;

DELETE FROM project_access_requests WHERE project IS NULL;

ALTER TABLE project_access_requests
  DROP CONSTRAINT IF EXISTS project_access_requests_project_or_reason_check;

ALTER TABLE project_access_requests
  DROP CONSTRAINT IF EXISTS project_access_requests_reason_length_check;

ALTER TABLE project_access_requests
  ALTER COLUMN project SET NOT NULL;

ALTER TABLE project_access_requests
  DROP COLUMN IF EXISTS request_reason;

CREATE UNIQUE INDEX idx_project_access_requests_pending_unique
  ON project_access_requests(user_id, lower(project))
  WHERE status = 'pending';
