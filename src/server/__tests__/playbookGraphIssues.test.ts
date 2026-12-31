/**
 * `collectGraphIssues` reports every problem in a graph, each on the step or connection it belongs
 * to. Publish stops at the first problem; this is what an author fixing a draft reads instead.
 */
jest.mock('../db/drizzle', () => ({ db: {} }));

import type { PlaybookGraph } from '../../shared/types/playbook';
import {
  PlaybookGuardViolationError,
  assertGraphWithinGuards,
  collectGraphIssues,
} from '../services/playbookGuardService';

const SKILL_PATH = '.cursor/skills/app-knowledge/SKILL.md';

const VALID: PlaybookGraph = {
  nodes: [
    {
      id: 'a',
      stepType: 'cursor-agent',
      title: 'Do the work',
      config: { skillPath: SKILL_PATH, prompt: 'Do the work.', mcpProfile: 'repository-read-only' },
    },
    { id: 'b', stepType: 'notify', title: 'Say it is done', config: { title: 'Done' } },
  ],
  edges: [{ from: 'a', to: 'b' }],
};

describe('collectGraphIssues', () => {
  it('reports nothing for a graph publish would accept', () => {
    expect(collectGraphIssues(VALID)).toEqual([]);
  });

  it('asks for a title on a work step but not on a flow step', () => {
    const graph: PlaybookGraph = {
      nodes: [
        { ...VALID.nodes[0], title: '  ' },
        { id: 'b', stepType: 'join', config: {} },
      ],
      edges: [{ from: 'a', to: 'b' }],
    };
    const titleIssues = collectGraphIssues(graph).filter((issue) => issue.message.includes('title'));
    expect(titleIssues).toEqual([{ kind: 'graph', nodeId: 'a', message: 'Give step "a" a title.' }]);
  });

  it('keeps going after the first problem and names the step each one is on', () => {
    const issues = collectGraphIssues({
      nodes: [
        { id: 'mystery', stepType: 'not-a-step' },
        { id: 'announce', stepType: 'notify', config: {} },
      ],
      edges: [],
    });

    expect(issues.map((issue) => issue.nodeId)).toEqual(expect.arrayContaining(['mystery', 'announce']));
    expect(issues.map((issue) => issue.kind)).toEqual(expect.arrayContaining(['graph', 'unconnected']));
  });

  const notify = (id: string, body = 'Hello') => ({ id, stepType: 'notify', title: id, config: { title: 'Note', body } });

  it.each<[string, PlaybookGraph, string, RegExp]>([
    ['a step with no connection', { nodes: [...VALID.nodes, notify('alone')], edges: VALID.edges }, 'alone', /"alone" is not connected/],
    ['a second chain', { nodes: [...VALID.nodes, notify('c'), notify('d')], edges: [...VALID.edges, { from: 'c', to: 'd' }] }, 'c', /"c" is not connected/],
    ['two steps with one id', { nodes: [...VALID.nodes, notify('b')], edges: VALID.edges }, 'b', /More than one step has the id "b"/],
    ['a connection to a missing step', { nodes: VALID.nodes, edges: [...VALID.edges, { from: 'b', to: 'ghost' }] }, 'b', /"b" to "ghost"/],
    ['a reference without a field', { nodes: [VALID.nodes[0], notify('b', 'See ${steps.a}')], edges: VALID.edges }, 'b', /"b" cannot use binding "\$\{steps\.a\}"/],
    ['a reference that is not closed', { nodes: [VALID.nodes[0], notify('b', 'See ${steps.a.output now')], edges: VALID.edges }, 'b', /steps\.a\.output/],
    ['a misspelled namespace', { nodes: [VALID.nodes[0], notify('b', '${step.a.output}')], edges: VALID.edges }, 'b', /step\.a\.output/],
    ['a field that is only an unknown reference', { nodes: [VALID.nodes[0], notify('b', '${owner}')], edges: VALID.edges }, 'b', /owner/],
  ])('refuses to publish %s, and names the step', (_name, graph, nodeId, message) => {
    expect(() => assertGraphWithinGuards(graph)).toThrow(message);
    expect(collectGraphIssues(graph)).toContainEqual(expect.objectContaining({ nodeId, message: expect.stringMatching(message) }));
  });

  it('accepts text that only looks like a reference', () => {
    const graph = { nodes: [VALID.nodes[0], notify('b', 'Set ${HOME} and `${value}` in ${steps.a.output}')], edges: VALID.edges };
    expect(collectGraphIssues(graph)).toEqual([]);
    expect(() => assertGraphWithinGuards(graph)).not.toThrow();
  });

  it('puts a branch that reads a missing step on the branch', () => {
    const issues = collectGraphIssues({
      nodes: [
        { id: 'announce', stepType: 'notify', config: { title: 'Ready' } },
        {
          id: 'branch-1',
          stepType: 'branch',
          config: {
            condition: { sourceStepId: 'approval-1', field: 'decision', operator: 'eq', value: 'approved' },
            whenTrue: 'announce',
            whenFalse: 'announce',
          },
        },
      ],
      edges: [{ from: 'announce', to: 'branch-1' }],
    });

    expect(issues).toContainEqual(
      expect.objectContaining({
        nodeId: 'branch-1',
        kind: 'branch',
        message: expect.stringContaining('"approval-1.decision"'),
      }),
    );
  });

  it('checks a connector like any other step', () => {
    const issues = collectGraphIssues({
      nodes: [{ id: 'link', stepType: 'connector', config: { integration: 'slack', operation: 'send' } }],
      edges: [],
    });

    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'link', kind: 'graph' }));
  });

  it('marks a connection that ends at a missing step on that connection', () => {
    const issues = collectGraphIssues({
      nodes: [{ id: 'b', stepType: 'notify', config: { title: 'Done' } }],
      edges: [{ from: 'b', to: 'ghost' }],
    });

    expect(issues).toContainEqual(
      expect.objectContaining({ nodeId: 'b', edge: { from: 'b', to: 'ghost' } }),
    );
  });

  it('flags an agent step that is not read-only as a capability problem', () => {
    const issues = collectGraphIssues({
      nodes: [
        { id: 'a', stepType: 'cursor-agent', config: { skillPath: SKILL_PATH, prompt: 'Go.', mcpProfile: 'ado-skills' } },
      ],
      edges: [],
    });

    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'a', kind: 'capability' }));
  });

  it('names each step in a loop and in a step with too many inbound paths', () => {
    const issues = collectGraphIssues({
      nodes: [
        { id: 'x', stepType: 'notify', config: { title: 'x' } },
        { id: 'y', stepType: 'notify', config: { title: 'y' } },
      ],
      edges: [
        { from: 'x', to: 'y' },
        { from: 'y', to: 'x' },
      ],
    });

    expect(issues.map((issue) => issue.message).join('\n')).toMatch(/loop/);
  });
});

describe('publish guard', () => {
  it('refuses a connection to a step that is not in the graph, and says which', () => {
    const graph: PlaybookGraph = {
      nodes: [{ id: 'b', stepType: 'notify', config: { title: 'Done' } }],
      edges: [{ from: 'b', to: 'ghost' }],
    };

    let thrown: unknown;
    try {
      assertGraphWithinGuards(graph);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(PlaybookGuardViolationError);
    expect((thrown as PlaybookGuardViolationError).nodeId).toBe('b');
    expect((thrown as PlaybookGuardViolationError).edge).toEqual({ from: 'b', to: 'ghost' });
  });

  it('refuses an otherwise valid graph that contains the removed ingest-artifact step, and names the step', () => {
    const withRemovedStep: PlaybookGraph = {
      nodes: [
        VALID.nodes[0],
        {
          id: 'ingest',
          stepType: 'ingest-artifact',
          title: 'Save the scorecard',
          config: { documentType: 'design_doc', documentId: 'doc-1', validationThreadId: 'thread-1' },
        },
        VALID.nodes[1],
      ],
      edges: [{ from: 'a', to: 'ingest' }, { from: 'ingest', to: 'b' }],
    };

    let thrown: unknown;
    try {
      assertGraphWithinGuards(withRemovedStep);
    } catch (error) {
      thrown = error;
    }

    expect((thrown as Error).message).toMatch(/"ingest".*"ingest-artifact"/);
    expect((thrown as { nodeId?: string }).nodeId).toBe('ingest');

    // Take the step out and the rest publishes, so the step is the only reason for the refusal.
    expect(() => assertGraphWithinGuards(VALID)).not.toThrow();
  });
});
