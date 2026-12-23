-- Up Migration
-- The Part 4 migration found interactive steps by static assignee. Requirement-to-PR assigns
-- its interactive steps to the requester at runtime, so migrate those definitions separately.
WITH rewritten AS (
  SELECT v.id, jsonb_agg(
    CASE
      WHEN n.node->>'stepType' = 'cursor-agent'
        AND (n.node->'config' ? 'handoffToGate' OR n.node->'config'->>'reviewByInitiator' = 'true')
      THEN CASE
        -- Earlier templates got the issue payload type from the retired Skill frontmatter.
        WHEN n.node->'config' ? 'handoffToGate'
          AND n.node->'config'->>'skillPath' = 'agent-skills/apex/requirement-issue-intake/SKILL.md'
          AND NOT (n.node->'config' ? 'proposalKind')
        THEN jsonb_set(jsonb_set(n.node, '{stepType}', '"interactive-agent"'),
          '{config,proposalKind}', '"github-issues@1"')
        ELSE jsonb_set(n.node, '{stepType}', '"interactive-agent"')
      END
      ELSE n.node
    END ORDER BY n.position
  ) AS nodes
  FROM playbook_definition_versions v
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(v.graph->'nodes') = 'array' THEN v.graph->'nodes' ELSE '[]'::jsonb END
  ) WITH ORDINALITY AS n(node, position)
  GROUP BY v.id
  HAVING bool_or(n.node->>'stepType' = 'cursor-agent'
    AND (n.node->'config' ? 'handoffToGate' OR n.node->'config'->>'reviewByInitiator' = 'true'))
)
UPDATE playbook_definition_versions v
SET graph = jsonb_set(v.graph, '{nodes}', rewritten.nodes)
FROM rewritten
WHERE v.id = rewritten.id;

UPDATE playbook_step_runs s
SET step_type = 'interactive-agent'
FROM playbook_runs r
JOIN playbook_definition_versions v ON v.id = r.definition_version_id
WHERE s.run_id = r.id
  AND s.step_type = 'cursor-agent'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(v.graph->'nodes') = 'array' THEN v.graph->'nodes' ELSE '[]'::jsonb END
    ) AS n(node)
    WHERE n.node->>'id' = regexp_replace(s.step_id, '#[0-9]+$', '')
      AND n.node->>'stepType' = 'interactive-agent'
      AND (n.node->'config' ? 'handoffToGate' OR n.node->'config'->>'reviewByInitiator' = 'true')
  );

-- Down Migration
-- Match the Part 4 step-type migration: do not rewrite graphs a second time on rollback.
SELECT 1;
