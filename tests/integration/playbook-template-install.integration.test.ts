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
import { flowToGraph, graphToFlow, nameBranchEdgesByTarget, syncBranchEdges } from '../../src/client/utils/playbookCanvasGraph';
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
    (project,skill_provider,skill_repo,skill_branch,friendly_name,is_default,interview_skill_options)
    VALUES ($1,'github',$2,'main','Repository',true,$3) RETURNING id`,
  [name, REPO, JSON.stringify([{ key: 'build-intake', friendlyName: 'Build intake', path: '.cursor/skills/build-intake/SKILL.md' }])]);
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

/** The author opens the stored draft on the canvas and edits the last step. */
function editOnCanvas(draft: PlaybookGraph): PlaybookGraph {
  const flow = graphToFlow(nameBranchEdgesByTarget(draft), {}, {});
  const opened = flowToGraph(flow.nodes, flow.edges);
  return syncBranchEdges({
    ...opened,
    nodes: opened.nodes.map((node, index) => (index === opened.nodes.length - 1 ? { ...node, title: 'Edited on the canvas' } : node)),
  });
}

const arrows = (graph: PlaybookGraph) => graph.edges.map((edge) => `${edge.from} -> ${edge.to}`).sort();

it('saves, checks and publishes every shipped template after an edit on the canvas', async () => {
  for (const template of catalog.loadPlaybookTemplateCatalog()) {
    const key = template.templateKey;
    const project = `New ${key}`;
    const { rows: [definition] } = await client.query('SELECT id FROM playbook_definitions WHERE project=$1', [project]);
    const { body: detail } = await request(app).get(`/definitions/${definition.id}`).query({ project });
    const graph = editOnCanvas(detail.draft.graph);

    const checked = await request(app).post('/graph/validate').send({ project, graph });
    expect([key, checked.status, checked.body]).toEqual([key, 200, { issues: [], setup: [] }]);

    const saved = await request(app).put(`/definitions/${definition.id}/draft`).send({
      project, name: detail.definition.name, description: detail.definition.description, graph,
      expectedDraftUpdatedAt: detail.draft.updatedAt,
    });
    expect([key, saved.status, saved.body.error]).toEqual([key, 200, undefined]);

    const published = await request(app).post(`/definitions/${definition.id}/publish`).send({
      project, expectedDraftUpdatedAt: saved.body.draft.updatedAt,
    });
    expect([key, published.status, published.body.error]).toEqual([key, 201, undefined]);

    const { rows: [version] } = await client.query(
      `SELECT graph FROM playbook_definition_versions WHERE definition_id=$1 AND status='published'`, [definition.id]);
    expect([key, graphProblems(version.graph)]).toEqual([key, []]);
    expect([key, arrows(version.graph)]).toEqual([key, arrows(template.graph)]);
    expect(byId(version.graph).map(({ id, config }) => ({ id, config }))).toEqual(byId(graph).map(({ id, config }) => ({ id, config })));
  }
});

it('uses only step types that an author can add, apart from the two templates Apex starts itself', async () => {
  const { body } = await request(app).get('/step-types').query({ project: 'New agent-skills-to-pr' });
  const addable = new Set(body.items.filter((item: { addable: boolean }) => item.addable).map((item: { stepType: string }) => item.stepType));
  // Another part of Apex starts these runs and supplies what the step needs. No other template may
  // use a step that the palette does not offer, and a connector step is retired everywhere.
  const startedByApex: Record<string, string[]> = { 'core-interview': ['interview'], 'build-from-prompt': ['interview', 'build'] };
  for (const template of catalog.loadPlaybookTemplateCatalog()) {
    const notAddable = [...new Set(template.graph.nodes.map(({ stepType }) => stepType))].filter((type) => !addable.has(type));
    expect([template.templateKey, notAddable]).toEqual([template.templateKey, startedByApex[template.templateKey] ?? []]);
    expect(notAddable).not.toContain('connector');
  }
});

it('shows missing project setup as setup to complete, and still saves the draft', async () => {
  const project = 'Project without setup';
  await client.query(`INSERT INTO project_menu_settings (project,enabled_views) VALUES ($1,'["playbooks"]')`, [project]);
  const installed = await request(app).post('/templates/agent-skills-to-pr/install').send({ project });
  expect(installed.status).toBe(201);
  const graph = editOnCanvas(installed.body.draft.graph);
  const checked = await request(app).post('/graph/validate').send({ project, graph });
  expect(checked.body).toEqual({
    issues: [],
    setup: [{ stepId: 'deliver', stepTitle: expect.any(String), message: expect.stringContaining('Project Settings') }],
  });
  const saved = await request(app).put(`/definitions/${installed.body.definition.id}/draft`).send({
    project, name: installed.body.definition.name, graph, expectedDraftUpdatedAt: installed.body.draft.updatedAt,
  });
  expect(saved.status).toBe(200);
  const published = await request(app).post(`/definitions/${installed.body.definition.id}/publish`)
    .send({ project, expectedDraftUpdatedAt: saved.body.draft.updatedAt });
  expect(published.status).toBe(409);
  expect(published.body).toMatchObject({ code: 'PLAYBOOK_SETUP_REQUIRED', nodeId: 'deliver', gaps: checked.body.setup });
});

it('shows an interview profile that the project does not offer as setup', async () => {
  const project = 'Project without setup';
  const { graph } = catalog.loadPlaybookTemplateCatalog().find(({ templateKey }) => templateKey === 'build-from-prompt')!;
  const checked = await request(app).post('/graph/validate').send({ project, graph });
  expect(checked.body.issues).toEqual([]);
  expect(checked.body.setup).toContainEqual({
    stepId: 'intake', stepTitle: expect.any(String), message: expect.stringContaining('interview profile "build-intake"'),
  });
});

it('saves a draft that has structure problems, and refuses to publish it', async () => {
  const project = 'New agent-skills-to-pr';
  const { rows: [definition] } = await client.query('SELECT id, name FROM playbook_definitions WHERE project=$1', [project]);
  const { body: detail } = await request(app).get(`/definitions/${definition.id}`).query({ project });
  const graph = { ...detail.draft.graph, nodes: [...detail.draft.graph.nodes, { id: 'loose', stepType: 'notify', title: 'Loose', config: { title: 'x' } }] };
  const saved = await request(app).put(`/definitions/${definition.id}/draft`).send({
    project, name: definition.name, graph, expectedDraftUpdatedAt: detail.draft.updatedAt,
  });
  expect(saved.status).toBe(200);
  const published = await request(app).post(`/definitions/${definition.id}/publish`)
    .send({ project, expectedDraftUpdatedAt: saved.body.draft.updatedAt });
  expect(published.status).toBe(400);
  expect(published.body).toMatchObject({ nodeId: 'loose', error: expect.stringContaining('"loose" is not connected') });
});
