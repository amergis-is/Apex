/**
 * Installs each shipped template into a project that has no Playbooks, then checks the stored graph:
 * every connection, every branch path and every `${steps.*}` reference. Then it edits a step the way
 * the canvas does, saves, and publishes. No agent runs.
 */
jest.mock('../../src/server/services/chatAgentService', () => ({}));
jest.mock('../../src/server/services/featureFlagService', () => ({
  ...jest.requireActual('../../src/server/services/featureFlagService'),
  isFeatureEnabled: async () => true,
}));

import express from 'express';
import pg from 'pg';
import request from 'supertest';
import { nameBranchEdgesByTarget, syncBranchEdges } from '../../src/client/utils/playbookCanvasGraph';
import type { PlaybookGraph, PlaybookGraphNode } from '../../src/shared/types/playbook';
import { getSuperAdminEmails } from '../../src/server/utils/superAdmin';
import { createScratchDatabase, type ScratchDatabase } from './support/scratch-db';

const USER = 'template-installer';
const REPO = 'example/new-project';
const DOCUMENTED = /^\$\{(input\.[A-Za-z]\w*|steps\.[A-Za-z][\w-]*(\.arms\.[A-Za-z][\w-]*)?\.[A-Za-z]\w*)\}$/;

let scratch: ScratchDatabase;
let client: pg.Client;
let pool: pg.Pool;
let catalog: typeof import('../../src/server/services/playbookTemplateCatalogService');
let guards: typeof import('../../src/server/services/playbookGuardService');
const app = express();

beforeAll(async () => {
  scratch = await createScratchDatabase('templateinstall');
  process.env.DATABASE_URL = scratch.connectionString;
  /* eslint-disable @typescript-eslint/no-require-imports -- bind the pool to the scratch database */
  pool = require('../../src/server/db').default;
  catalog = require('../../src/server/services/playbookTemplateCatalogService');
  guards = require('../../src/server/services/playbookGuardService');
  const router = require('../../src/server/routes/playbooks').default;
  /* eslint-enable @typescript-eslint/no-require-imports */
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  const email = getSuperAdminEmails()[0];
  app.use(express.json(), (req, _res, next) => {
    req.user = { profile: { oid: USER, upn: email } };
    next();
  }, router);
  await client.query('INSERT INTO app_users (oid,display_name,email) VALUES ($1,$1,$2)', [USER, email]);
}, 600_000);

afterAll(async () => {
  await pool?.end();
  await client?.end();
  await scratch?.drop();
});

/** Whether `to` can run without `without` having run first. Undefined means any path counts. */
function reachable(graph: PlaybookGraph, to: string, without?: string): boolean {
  const inbound = new Set(graph.edges.map((edge) => edge.to));
  const pending = graph.nodes.filter((node) => !inbound.has(node.id)).map((node) => node.id);
  const seen = new Set<string>();
  while (pending.length > 0) {
    const current = pending.pop()!;
    if (current === without || seen.has(current)) continue;
    if (current === to) return true;
    seen.add(current);
    pending.push(...graph.edges.filter((edge) => edge.from === current).map((edge) => edge.to));
  }
  return false;
}

/** Problems the publish check does not report, plus the ones it does. */
function graphProblems(graph: PlaybookGraph): string[] {
  const problems = guards.collectGraphIssues(graph).map((issue) => `${issue.nodeId}: ${issue.message}`);
  const ids = graph.nodes.map((node) => node.id);
  for (const id of new Set(ids)) {
    if (ids.filter((candidate) => candidate === id).length > 1) problems.push(`${id}: used by two steps`);
  }
  const starts = ids.filter((id) => !graph.edges.some((edge) => edge.to === id));
  if (starts.length !== 1) problems.push(`the engine starts at one step, but these have no step before them: ${starts.join(', ')}`);
  for (const edge of graph.edges) {
    if (!ids.includes(edge.from) || !ids.includes(edge.to)) problems.push(`${edge.from} -> ${edge.to}: no such step`);
    const source = graph.nodes.find((node) => node.id === edge.from);
    if (source?.stepType === 'branch') {
      const paths = [source.config?.whenTrue, source.config?.whenFalse];
      if (!paths.includes(edge.condition)) problems.push(`${edge.from} -> ${edge.to}: the branch has no path "${edge.condition}"`);
    } else if (edge.condition !== undefined) {
      problems.push(`${edge.from} -> ${edge.to}: only a branch can name a path`);
    }
  }
  for (const node of graph.nodes) {
    if (!reachable(graph, node.id)) problems.push(`${node.id}: no path reaches it`);
    for (const [placeholder] of JSON.stringify(node.config ?? {}).matchAll(/\$\{[^}]*\}?/g)) {
      if (!DOCUMENTED.test(placeholder)) problems.push(`${node.id}: ${placeholder} is not a reference`);
      const source = placeholder.match(/^\$\{steps\.([\w-]+)\./)?.[1];
      if (source && reachable(graph, node.id, source)) problems.push(`${node.id}: can run before "${source}"`);
    }
  }
  return problems;
}

async function newProject(name: string) {
  await client.query(`INSERT INTO project_menu_settings (project,enabled_views) VALUES ($1,'["playbooks"]')`, [name]);
  const { rows } = await client.query(`INSERT INTO project_skill_settings
    (project,skill_provider,skill_repo,skill_branch,friendly_name,is_default)
    VALUES ($1,'github',$2,'main','Repository',true) RETURNING id`, [name, REPO]);
  await client.query(`INSERT INTO project_cloud_agent_delivery (settings_id,target_branch) VALUES ($1,'main')`, [rows[0].id]);
}

const byId = (graph: PlaybookGraph): PlaybookGraphNode[] => [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id));

it('installs every shipped template into a new project with working connections and references', async () => {
  for (const template of catalog.loadPlaybookTemplateCatalog()) {
    const project = `New ${template.templateKey}`;
    await newProject(project);
    const response = await request(app).post(`/templates/${template.templateKey}/install`).send({ project });
    expect([template.templateKey, response.status, response.body.error]).toEqual([template.templateKey, 201, undefined]);
    const { rows } = await client.query(`SELECT v.graph, v.status, d.template_version FROM playbook_definition_versions v
      JOIN playbook_definitions d ON d.id = v.definition_id WHERE d.project = $1`, [project]);
    expect(rows).toEqual([{ graph: template.graph, status: 'draft', template_version: template.templateVersion }]);
    expect([template.templateKey, graphProblems(rows[0].graph)]).toEqual([template.templateKey, []]);

    // An author opens the draft and edits a step. No connection may change.
    const opened = nameBranchEdgesByTarget(rows[0].graph);
    const edited = syncBranchEdges({
      ...opened,
      nodes: opened.nodes.map((node, index) => (index === 0 ? { ...node, title: 'Edited' } : node)),
    });
    expect([template.templateKey, graphProblems(edited)]).toEqual([template.templateKey, []]);
    const pairs = (graph: PlaybookGraph) => graph.edges.map((edge) => `${edge.from} -> ${edge.to}`).sort();
    expect(pairs(edited)).toEqual(pairs(template.graph));
  }
});

it('publishes the agent skills template after an edit on the canvas', async () => {
  const project = 'New agent-skills-to-pr';
  const { rows: [definition] } = await client.query('SELECT id FROM playbook_definitions WHERE project=$1', [project]);
  const { body: detail } = await request(app).get(`/definitions/${definition.id}`).query({ project });
  const opened = nameBranchEdgesByTarget(detail.draft.graph);
  const graph = syncBranchEdges({
    ...opened,
    nodes: opened.nodes.map((node) => (node.id === 'report' ? { ...node, title: 'Tell me the result' } : node)),
  });
  const saved = await request(app).put(`/definitions/${definition.id}/draft`).send({
    project, name: detail.definition.name, description: detail.definition.description, graph,
    expectedDraftUpdatedAt: detail.draft.updatedAt,
  });
  expect([saved.status, saved.body.error]).toEqual([200, undefined]);
  const published = await request(app).post(`/definitions/${definition.id}/publish`)
    .send({ project, expectedDraftUpdatedAt: saved.body.draft.updatedAt });
  expect([published.status, published.body.error]).toEqual([201, undefined]);
  const { rows: [version] } = await client.query(
    `SELECT graph FROM playbook_definition_versions WHERE definition_id=$1 AND status='published'`, [definition.id]);
  expect(graphProblems(version.graph)).toEqual([]);
  expect(byId(version.graph).map(({ id, config }) => ({ id, config }))).toEqual(byId(graph).map(({ id, config }) => ({ id, config })));
});
