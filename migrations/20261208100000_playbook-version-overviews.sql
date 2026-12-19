-- Up Migration

-- Stored AI overview per published Playbook version (Item #9). One row at most per version. A row
-- is written once and never regenerated for that version.
CREATE TABLE playbook_version_overviews (
  version_id uuid PRIMARY KEY REFERENCES playbook_definition_versions(id) ON DELETE CASCADE,
  status text NOT NULL,
  overview jsonb,
  model_id text,
  generated_at timestamptz,
  CONSTRAINT playbook_version_overviews_status_check CHECK (
    status IN ('generating', 'ready', 'failed')
  ),
  CONSTRAINT playbook_version_overviews_ready_check CHECK (
    status <> 'ready' OR (overview IS NOT NULL AND generated_at IS NOT NULL)
  )
);

-- Down Migration

DROP TABLE IF EXISTS playbook_version_overviews;
