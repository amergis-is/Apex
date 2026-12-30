import type {
  PlaybookGraph,
  PlaybookGraphNode,
  PlaybookRunDetail,
  PlaybookStepRun,
} from '../../../shared/types/playbook';
import {
  groupTimelineSteps,
  latestStepForNode,
  paramsWithRunView,
  personWaitLabel,
  upcomingSteps,
} from '../playbookRunConsoleModel';

function step(id: string, stepId: string): PlaybookStepRun {
  return {
    id,
    stepId,
    stepType: 'cursor-agent',
    status: 'completed',
    title: stepId,
    startedAt: '2026-12-10T00:00:00.000Z',
    completedAt: '2026-12-10T00:01:00.000Z',
  } as PlaybookStepRun;
}

describe('groupTimelineSteps', () => {
  it('keeps non-loop steps as single entries and groups consecutive #pass steps', () => {
    const entries = groupTimelineSteps([
      step('s1', 'setup'),
      step('s2', 'draft#1'),
      step('s3', 'review#1'),
      step('s4', 'draft#2'),
      step('s5', 'review#2'),
      step('s6', 'publish'),
    ]);

    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({ kind: 'single', index: 1 });
    expect(entries[1]).toMatchObject({
      kind: 'loop-group',
      passes: [
        { passNumber: 1, steps: [{ index: 2 }, { index: 3 }] },
        { passNumber: 2, steps: [{ index: 4 }, { index: 5 }] },
      ],
    });
    expect(entries[2]).toMatchObject({ kind: 'single', index: 6 });
  });
});

function run(overrides: Partial<PlaybookRunDetail>): PlaybookRunDetail {
  return {
    runId: 'run-1',
    status: 'running',
    steps: [],
    currentStepId: null,
    suspension: null,
    ...overrides,
  } as PlaybookRunDetail;
}

function graph(nodes: Array<string | PlaybookGraphNode>, edges: string[]): PlaybookGraph {
  return {
    nodes: nodes.map((node) => (typeof node === 'string' ? { id: node, stepType: 'notify' } : node)),
    edges: edges.map((edge) => {
      const [from, to] = edge.split('>');
      return { from, to };
    }),
  };
}

describe('upcomingSteps', () => {
  const ids = (detail: PlaybookRunDetail, definition: PlaybookGraph) => {
    const { nodes, undecided } = upcomingSteps(detail, definition);
    return { ids: nodes.map((node) => node.id), undecided };
  };

  it('follows a straight line to the end', () => {
    expect(ids(run({ steps: [step('s1', 'a')] }), graph(['a', 'b', 'c'], ['a>b', 'b>c'])))
      .toEqual({ ids: ['b', 'c'], undecided: false });
  });

  it('stops at the first branch and includes it', () => {
    const definition = graph(
      ['a', 'b', { id: 'pick', stepType: 'branch' }, 'x', 'y'],
      ['a>b', 'b>pick', 'pick>x', 'pick>y'],
    );
    expect(ids(run({ steps: [step('s1', 'a')] }), definition))
      .toEqual({ ids: ['b', 'pick'], undecided: true });
    expect(ids(run({ steps: [step('s1', 'pick')] }), definition))
      .toEqual({ ids: [], undecided: true });
  });

  it('stops at a loop and at a parallel split', () => {
    expect(ids(
      run({ steps: [step('s1', 'a')] }),
      graph(['a', { id: 'each', stepType: 'foreach' }, 'body'], ['a>each', 'each>body']),
    )).toEqual({ ids: ['each'], undecided: true });
    expect(ids(run({ steps: [step('s1', 'a')] }), graph(['a', 'x', 'y'], ['a>x', 'a>y'])))
      .toEqual({ ids: [], undecided: true });
  });

  it('starts from the first node while the run is queued', () => {
    expect(ids(run({ status: 'queued' }), graph(['a', 'b'], ['a>b'])))
      .toEqual({ ids: ['a', 'b'], undecided: false });
  });

  it('shows nothing for a run that ended', () => {
    expect(ids(run({ status: 'cancelled', steps: [step('s1', 'a')] }), graph(['a', 'b'], ['a>b'])))
      .toEqual({ ids: [], undecided: false });
  });

  it('does not loop forever on a cycle', () => {
    expect(ids(run({ steps: [step('s1', 'a')] }), graph(['a', 'b'], ['a>b', 'b>a'])))
      .toEqual({ ids: ['b'], undecided: false });
  });
});

function interactiveDraft(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return { threadId: 'thread-1', assigneeUserId: 'user-1', ...fields };
}

describe('personWaitLabel', () => {
  const chat = { ...step('s1', 'chat'), status: 'suspended', agentRunId: null } as PlaybookStepRun;
  const parked = run({
    status: 'suspended',
    suspension: { stepId: 'chat', reason: 'interactive_agent', deadline: null },
  });

  it('returns null when the agent run is still open on an interactive step', () => {
    expect(personWaitLabel(parked, { ...chat, agentRunId: 'agent-1' })).toBeNull();
  });

  it('shows Needs approval when an approvable proposal is ready', () => {
    const withProposal = {
      ...chat,
      outputInline: interactiveDraft({
        proposalText: 'Notes.',
        proposalOk: true,
      }),
    } as PlaybookStepRun;
    expect(personWaitLabel(parked, withProposal)).toBe('Needs approval');
  });

  it.each([
    ['outputInline missing', {}],
    ['outputInline not a draft', { outputInline: { proposalText: 'x' } }],
    ['empty proposalText', { outputInline: interactiveDraft({ proposalText: '', proposalOk: true }) }],
    ['proposalOk false', { outputInline: interactiveDraft({ proposalText: 'Notes.', proposalOk: false }) }],
    ['handoffToGate set', { outputInline: interactiveDraft({ proposalText: 'Notes.', proposalOk: true, handoffToGate: true }) }],
  ])('shows Needs a reply when reply is needed (%s)', (_label, overrides) => {
    expect(personWaitLabel(parked, { ...chat, ...overrides } as PlaybookStepRun)).toBe('Needs a reply');
  });

  it('shows Needs a reply when the interactive draft has no approvable proposal yet', () => {
    expect(personWaitLabel(parked, chat)).toBe('Needs a reply');
  });

  it('shows Needs approval for approval_gate suspension on the matching step', () => {
    const gateStep = { ...step('s2', 'approve'), status: 'suspended' } as PlaybookStepRun;
    const gateRun = run({
      status: 'suspended',
      suspension: { stepId: 'approve', reason: 'approval_gate', deadline: null },
    });
    expect(personWaitLabel(gateRun, gateStep)).toBe('Needs approval');
  });

  it('is empty when the run waits on a machine', () => {
    const build = run({ suspension: { stepId: 'chat', reason: 'build', deadline: null } });
    expect(personWaitLabel(build, chat)).toBeNull();
  });

  it('is empty when the step does not match the suspension', () => {
    expect(personWaitLabel(parked, { ...chat, stepId: 'other' })).toBeNull();
  });
});

describe('latestStepForNode', () => {
  it('finds the newest loop pass of a node', () => {
    const steps = [step('s1', 'draft'), step('s2', 'draft#1'), step('s3', 'draft#2')];
    expect(latestStepForNode(steps, 'draft')?.id).toBe('s3');
    expect(latestStepForNode(steps, 'publish')).toBeNull();
  });
});

describe('paramsWithRunView', () => {
  it('changes only the view', () => {
    const params = new URLSearchParams('project=Apex&view=map');
    expect(paramsWithRunView(params, 'workspace').toString()).toBe('project=Apex');
    expect(params.toString()).toBe('project=Apex&view=map');
  });
});
