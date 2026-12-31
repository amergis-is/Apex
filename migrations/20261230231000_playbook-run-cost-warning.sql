-- Up Migration
-- An author can set a cost at which Apex warns the person who started a run. It never stops a run.
ALTER TABLE playbook_definitions
  ADD COLUMN cost_warning_usd numeric(10, 2),
  ADD CONSTRAINT playbook_definitions_cost_warning_check CHECK (cost_warning_usd > 0);

-- Set when the warning was sent, so a run warns once.
ALTER TABLE playbook_runs ADD COLUMN cost_warned_at timestamptz;

-- Down Migration
ALTER TABLE playbook_runs DROP COLUMN IF EXISTS cost_warned_at;
ALTER TABLE playbook_definitions DROP CONSTRAINT IF EXISTS playbook_definitions_cost_warning_check;
ALTER TABLE playbook_definitions DROP COLUMN IF EXISTS cost_warning_usd;
