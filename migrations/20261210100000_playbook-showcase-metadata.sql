-- Up Migration: add module_tags and showcase_opt_in to playbook_shared_templates (Part 4, Item #2)

ALTER TABLE playbook_shared_templates
  ADD COLUMN IF NOT EXISTS module_tags text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS showcase_opt_in boolean NOT NULL DEFAULT true;

-- Down Migration

ALTER TABLE playbook_shared_templates
  DROP COLUMN IF EXISTS showcase_opt_in,
  DROP COLUMN IF EXISTS module_tags;
