-- Up Migration
-- Authors do not set a cost warning. Nothing reads these columns.
ALTER TABLE playbook_runs DROP COLUMN IF EXISTS cost_warned_at;
ALTER TABLE playbook_definitions DROP CONSTRAINT IF EXISTS playbook_definitions_cost_warning_check;
ALTER TABLE playbook_definitions DROP COLUMN IF EXISTS cost_warning_usd;

-- Down Migration
ALTER TABLE playbook_definitions
  ADD COLUMN cost_warning_usd numeric(10, 2),
  ADD CONSTRAINT playbook_definitions_cost_warning_check CHECK (cost_warning_usd > 0);
ALTER TABLE playbook_runs ADD COLUMN cost_warned_at timestamptz;
