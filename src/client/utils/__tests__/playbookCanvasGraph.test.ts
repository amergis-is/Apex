import { flowToGraph, graphToFlow, initialStepConfig, nameBranchEdgesByTarget, positionsAfterDrag, syncBranchEdges } from '../playbookCanvasGraph';
import agentSkillsTemplate from '../../../server/playbookTemplates/agent-skills-to-pr.json';
import designDocTemplate from '../../../server/playbookTemplates/design-doc-validation.json';
import type { PlaybookGraph } from '../../../shared/types/playbook';

const graph: PlaybookGraph = {
  nodes: [
    { id: 'branch-1', stepType: 'branch', config: { whenTrue: 'notify-1', whenFalse: 'notify-2' } },
    { id: 'notify-1', stepType: 'notify' },
    { id: 'notify-2', stepType: 'notify' },
  ],
  edges: [
    { from: 'branch-1', to: 'notify-1' },
    { from: 'branch-1', to: 'notify-2' },
  ],
};

it('starts a new agent step as Brief, and gives no other step the setting', () => {
  expect(initialStepConfig('cursor-agent')).toEqual({ runContext: 'brief' });
  expect(initialStepConfig('interactive-agent')).toEqual({ runContext: 'brief' });
  expect(initialStepConfig('cloud-agent')).toEqual({});
  expect(initialStepConfig('approval-gate')).toEqual({});
});

describe('positions after a drag', () => {
  const node = (id: string, x: number, y: number) => ({
    id,
    type: 'playbookStep',
    position: { x, y },
    data: { stepType: 'notify', label: id, config: {} },
  });

  it('keeps siblings when only the dropped node is reported', () => {
    expect(positionsAfterDrag(
      [node('a', 10, 20), node('b', 400, 20)],
      [node('a', 80, 90)],
    )).toEqual({
      a: { x: 80, y: 90 },
      b: { x: 400, y: 20 },
    });
  });
});

describe('parallel split flag', () => {
  it('keeps parallel through a canvas round trip and leaves other nodes unmarked', () => {
    const split: PlaybookGraph = {
      nodes: [
        { id: 'split', stepType: 'notify', parallel: true },
        { id: 'left', stepType: 'notify' },
        { id: 'join-1', stepType: 'join' },
      ],
      edges: [
        { from: 'split', to: 'left' },
        { from: 'left', to: 'join-1' },
      ],
    };

    const flow = graphToFlow(split, {}, {});
    expect(flow.nodes.find((node) => node.id === 'split')?.data.parallel).toBe(true);

    const saved = flowToGraph(flow.nodes, flow.edges);
    expect(saved.nodes.find((node) => node.id === 'split')?.parallel).toBe(true);
    expect(saved.nodes.find((node) => node.id === 'left')?.parallel).toBeUndefined();
  });
});

describe('playbook canvas branch edges', () => {
  it('stamps continuation names onto edges when the branch picker targets them', () => {
    const flow = graphToFlow(graph, {}, {});
    const saved = flowToGraph(flow.nodes, flow.edges);

    expect(saved.edges).toEqual([
      { from: 'branch-1', to: 'notify-1', condition: 'notify-1' },
      { from: 'branch-1', to: 'notify-2', condition: 'notify-2' },
    ]);
  });

  it('creates the two outbound edges from the picker when none have been drawn', () => {
    const next = syncBranchEdges({ ...graph, edges: [] });

    expect(next.edges).toEqual([
      { from: 'branch-1', to: 'notify-1', condition: 'notify-1' },
      { from: 'branch-1', to: 'notify-2', condition: 'notify-2' },
    ]);
  });

  it('keeps edges that do not leave the branch', () => {
    const next = syncBranchEdges({
      ...graph,
      edges: [{ from: 'notify-1', to: 'notify-2', condition: 'kept' }],
    });

    expect(next.edges).toEqual([
      { from: 'notify-1', to: 'notify-2', condition: 'kept' },
      { from: 'branch-1', to: 'notify-1', condition: 'notify-1' },
      { from: 'branch-1', to: 'notify-2', condition: 'notify-2' },
    ]);
  });
});

describe('templates whose branch paths have names of their own', () => {
  const templates = [agentSkillsTemplate.graph, designDocTemplate.graph] as unknown as PlaybookGraph[];
  const pairs = (candidate: PlaybookGraph) => candidate.edges.map((edge) => `${edge.from}:${edge.to}`).sort();

  it.each(templates)('keeps every connection when an author edits a step', (template) => {
    expect(syncBranchEdges(template).edges).toEqual(expect.arrayContaining(template.edges));
    expect(syncBranchEdges(template).edges).toHaveLength(template.edges.length);
    const flow = graphToFlow(template, {}, {});
    expect(flowToGraph(flow.nodes, flow.edges).edges).toEqual(template.edges);
  });

  it.each(templates)('names each path by its step, so the branch settings show where it goes', (template) => {
    const loaded = nameBranchEdgesByTarget(template);
    expect(pairs(loaded)).toEqual(pairs(template));
    for (const branch of loaded.nodes.filter((node) => node.stepType === 'branch')) {
      const original = template.nodes.find((node) => node.id === branch.id)!;
      for (const key of ['whenTrue', 'whenFalse']) {
        const target = template.edges.find((edge) => edge.from === branch.id && edge.condition === original.config![key])!.to;
        expect(branch.config![key]).toBe(target);
        expect(loaded.edges).toContainEqual({ from: branch.id, to: target, condition: target });
      }
    }
    expect(nameBranchEdgesByTarget(loaded)).toBe(loaded);
  });
});
