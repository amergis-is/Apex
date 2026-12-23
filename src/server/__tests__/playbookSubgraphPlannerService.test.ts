/**
 * The prompt-to-subgraph planner: the reply parser, the merge into the draft, the publish-guard
 * check on the merged graph, and the single repair pass.
 */
const mockInvokeBedrockText = jest.fn();
const mockListBaseSkills = jest.fn();
const mockListProjectSkills = jest.fn();

jest.mock('../services/bedrockService', () => ({
  invokeBedrockText: (...args: unknown[]) => mockInvokeBedrockText(...args),
  parseModelJsonReply: (text: string): unknown => {
    const trimmed = text.trim();
    try {
      return JSON.parse(trimmed);
    } catch {
      return null;
    }
  },
}));

jest.mock('../services/playbookSkillCatalogService', () => ({
  listPlaybookSkillOptions: () => mockListBaseSkills(),
}));

jest.mock('../services/playbookProjectSkillService', () => ({
  listProjectPlaybookSkillOptions: (...args: unknown[]) =>
    mockListProjectSkills(...args),
}));

jest.mock('../services/playbookOverviewService', () => ({
  summarizeGraphForOverview: (graph: { nodes: unknown[] }) =>
    `nodes:${graph.nodes.length}`,
}));

import type { PlaybookGraph } from '../../shared/types/playbook';
import {
  buildPlannerPrompt,
  describeSkills,
  mergeProposal,
  newGraphIssues,
  parsePlannerProposal,
  PlaybookPlannerError,
  planPlaybookSubgraph,
} from '../services/playbookSubgraphPlannerService';

const base: PlaybookGraph = {
  nodes: [
    {
      id: 'start',
      stepType: 'approval-gate',
      title: 'Start',
      config: { subject: 'Begin' },
    },
  ],
  edges: [],
};

const investigate = {
  nodes: [
    {
      id: 'investigate',
      stepType: 'cursor-agent',
      title: 'Investigate',
      config: {
        prompt: 'Look at the last day of errors.',
        mcpProfile: 'repository-read-only',
      },
    },
  ],
  edges: [],
  explanation: 'One read-only agent step looks at the errors.',
};

const validReply = JSON.stringify(investigate);

const planInput = {
  project: 'Apex',
  userId: 'user-1',
  goal: 'Investigate the errors',
  graph: base,
  selectedNodeId: 'start',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockListBaseSkills.mockResolvedValue([]);
  mockListProjectSkills.mockResolvedValue([]);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('parsePlannerProposal', () => {
  it('accepts a proposal with nodes, edges, and an explanation', () => {
    const parsed = parsePlannerProposal(validReply);
    expect(parsed.ok).toBe(true);
  });

  it('rejects a reply without an explanation', () => {
    const { explanation: _omitted, ...rest } = investigate;
    expect(parsePlannerProposal(JSON.stringify(rest)).ok).toBe(false);
  });

  it('rejects a reply that is not JSON', () => {
    expect(parsePlannerProposal('Here is a plan.').ok).toBe(false);
  });
});

describe('mergeProposal', () => {
  it('renames a step id that the draft already uses', () => {
    const merged = mergeProposal(
      base,
      { ...investigate, nodes: [{ ...investigate.nodes[0], id: 'start' }] },
      undefined
    );
    expect(merged.newNodes.map((node) => node.id)).toEqual(['start-2']);
  });

  it('attaches new root steps to the selected step', () => {
    const merged = mergeProposal(base, investigate, 'start');
    expect(merged.newEdges).toEqual([{ from: 'start', to: 'investigate' }]);
    expect(merged.candidate.edges).toEqual([
      { from: 'start', to: 'investigate' },
    ]);
  });

  it('adds no connection when no step is selected', () => {
    const merged = mergeProposal(base, investigate, undefined);
    expect(merged.newEdges).toEqual([]);
  });

  it('drops a connection to an unnamed step and reports it', () => {
    const merged = mergeProposal(
      base,
      { ...investigate, edges: [{ from: 'investigate', to: 'ghost' }] },
      undefined
    );
    expect(merged.newEdges).toEqual([]);
    expect(merged.issues).toHaveLength(1);
    expect(merged.issues[0].message).toContain('"ghost"');
  });
});

describe('newGraphIssues', () => {
  it('reports an unregistered step type that the draft does not already have', () => {
    const merged = mergeProposal(
      base,
      {
        ...investigate,
        nodes: [{ id: 'teleport', stepType: 'teleport', title: 'Teleport' }],
      },
      undefined
    );
    const issues = newGraphIssues(base, merged.candidate);
    expect(issues.some((issue) => issue.nodeId === 'teleport')).toBe(true);
  });

  it('reports nothing for a valid read-only agent step', () => {
    const merged = mergeProposal(base, investigate, 'start');
    expect(newGraphIssues(base, merged.candidate)).toEqual([]);
  });
});

describe('planPlaybookSubgraph', () => {
  it('returns the plan after one pass when the first reply passes every check', async () => {
    mockInvokeBedrockText.mockResolvedValueOnce(validReply);

    const plan = await planPlaybookSubgraph(planInput);

    expect(plan.passes).toBe(1);
    expect(plan.issues).toEqual([]);
    expect(plan.nodes.map((node) => node.id)).toEqual(['investigate']);
    expect(plan.explanation).toContain('read-only');
    expect(mockInvokeBedrockText).toHaveBeenCalledWith(
      expect.stringContaining('Author goal: Investigate the errors'),
      { feature: 'playbook-planner', project: 'Apex', userId: 'user-1' },
      { maxTokens: 2048 }
    );
  });

  it('repairs once with the exact issues when the first reply fails a check', async () => {
    const broken = JSON.stringify({
      ...investigate,
      nodes: [{ id: 'teleport', stepType: 'teleport', title: 'Teleport' }],
    });
    mockInvokeBedrockText
      .mockResolvedValueOnce(broken)
      .mockResolvedValueOnce(validReply);

    const plan = await planPlaybookSubgraph(planInput);

    expect(plan.passes).toBe(2);
    expect(plan.issues).toEqual([]);
    const repairPrompt = mockInvokeBedrockText.mock.calls[1][0] as string;
    expect(repairPrompt).toContain('Your previous reply had these problems');
    expect(repairPrompt).toContain('Step "teleport"');
  });

  it('returns the remaining issues after the repair pass rather than hiding them', async () => {
    const broken = JSON.stringify({
      ...investigate,
      nodes: [{ id: 'teleport', stepType: 'teleport', title: 'Teleport' }],
    });
    mockInvokeBedrockText.mockResolvedValue(broken);

    const plan = await planPlaybookSubgraph(planInput);

    expect(mockInvokeBedrockText).toHaveBeenCalledTimes(2);
    expect(plan.passes).toBe(2);
    expect(plan.issues.some((issue) => issue.nodeId === 'teleport')).toBe(true);
  });

  it('throws when neither pass returns a reply Apex can read', async () => {
    mockInvokeBedrockText.mockResolvedValue('not json at all');

    await expect(planPlaybookSubgraph(planInput)).rejects.toBeInstanceOf(
      PlaybookPlannerError
    );
    expect(mockInvokeBedrockText).toHaveBeenCalledTimes(2);
  });

  it('grounds the prompt in the Skill Library, base skills first', async () => {
    mockListBaseSkills.mockResolvedValue([
      {
        path: '.cursor/skills/app-knowledge/SKILL.md',
        name: 'app-knowledge',
        description: 'Answers app questions',
        runnable: true,
        capabilities: null,
        group: 'base',
      },
    ]);
    mockListProjectSkills.mockResolvedValue([]);
    mockInvokeBedrockText.mockResolvedValueOnce(validReply);

    await planPlaybookSubgraph(planInput);

    const prompt = mockInvokeBedrockText.mock.calls[0][0] as string;
    expect(prompt).toContain(
      '.cursor/skills/app-knowledge/SKILL.md: app-knowledge. Answers app questions'
    );
    expect(prompt).toContain('cursor-agent');
  });
});

describe('buildPlannerPrompt and describeSkills', () => {
  it('asks for JSON only and names the selected step', () => {
    const prompt = buildPlannerPrompt({
      goal: 'Investigate',
      graph: base,
      selectedNodeId: 'start',
      stepsText: '- cursor-agent',
      skillsText: '- none.',
    });
    expect(prompt).toContain('Reply with the JSON object only.');
    expect(prompt).toContain('step "start"');
    expect(prompt).toContain('nodes:1');
  });

  it('leaves out Skills that are not runnable and says so when none remain', () => {
    expect(
      describeSkills([
        {
          path: 'a/SKILL.md',
          name: 'a',
          description: 'x',
          runnable: false,
          capabilities: null,
        },
      ])
    ).toContain('none');
  });
});
