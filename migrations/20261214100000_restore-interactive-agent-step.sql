-- Up Migration: restore interactive-agent step type for agent nodes with an assignee or interactive draft
--
-- Reverses the step-type merge from 20261123100000_unify-agent-task-step.sql now that skill-type
-- and skill-contract are retired and interactive agent tasks use their own node type again.

UPDATE playbook_definition_versions v
SET graph = jsonb_set(
  v.graph,
  '{nodes}',
  (
    SELECT jsonb_agg(
      CASE
        WHEN n.node->>'stepType' = 'cursor-agent'
          AND (
            COALESCE(n.node->'config'->>'assigneeUserId', '') <> ''
            OR COALESCE(n.node->'config'->>'assigneeEmail', '') <> ''
          )
          THEN jsonb_set(n.node, '{stepType}', '"interactive-agent"')
        ELSE n.node
      END
      ORDER BY n.position
    )
    FROM jsonb_array_elements(v.graph->'nodes') WITH ORDINALITY AS n(node, position)
  )
)
WHERE jsonb_typeof(v.graph->'nodes') = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v.graph->'nodes') AS e(node)
    WHERE e.node->>'stepType' = 'cursor-agent'
      AND (
        COALESCE(e.node->'config'->>'assigneeUserId', '') <> ''
        OR COALESCE(e.node->'config'->>'assigneeEmail', '') <> ''
      )
  );

UPDATE playbook_step_runs
SET step_type = 'interactive-agent'
WHERE step_type = 'cursor-agent'
  AND output_inline IS NOT NULL
  AND jsonb_typeof(output_inline) = 'object'
  AND (output_inline ? 'threadId' AND output_inline ? 'assigneeUserId');

-- Down Migration
SELECT 1;
