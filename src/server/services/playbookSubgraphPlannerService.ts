/**
 * Prompt-to-subgraph planner (Item #10). An author describes a part of a Playbook in plain
 * language. The model proposes new steps and connections, grounded in the registry, the Skill
 * Library, and the current draft. The server checks the merged graph with the same guards that
 * publish uses, and gives the model one repair pass when the check fails.
 *
 * The planner never writes a draft. It returns a proposal, and the author accepts or discards it.
 */
import { z } from 'zod';
import { invokeBedrockText, parseModelJsonReply } from './bedrockService';
import { collectGraphIssues } from './playbookGuardService';
import { listPlaybookStepPaletteItems } from './playbookStepPaletteService';
import { listPlaybookSkillOptions } from './playbookSkillCatalogService';
import { listProjectPlaybookSkillOptions } from './playbookProjectSkillService';
import { summarizeGraphForOverview } from './playbookOverviewService';
import type {
  PlaybookDryRunIssue,
  PlaybookGraph,
  PlaybookGraphEdge,
  PlaybookGraphNode,
  PlaybookSkillOption,
} from '../../shared/types/playbook';

/** Most new steps one proposal may add. The author can ask for more in a second request. */
export const PLANNER_MAX_NEW_STEPS = 12;
/** One proposal pass and one repair pass. A repair pass gets the exact issues back. */
const MAX_PLANNER_PASSES = 2;
const MAX_SKILLS_IN_PROMPT = 40;
const MAX_SCHEMA_CHARS = 1200;
const PLANNER_MAX_TOKENS = 2048;

export class PlaybookPlannerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlaybookPlannerError';
  }
}

const proposalSchema = z.object({
  nodes: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(60),
        stepType: z.string().trim().min(1).max(80),
        title: z.string().trim().min(1).max(120),
        config: z.record(z.string(), z.unknown()).optional(),
      })
    )
    .min(1)
    .max(PLANNER_MAX_NEW_STEPS),
  edges: z
    .array(
      z.object({
        from: z.string().trim().min(1).max(60),
        to: z.string().trim().min(1).max(60),
        condition: z.string().trim().min(1).max(200).optional(),
      })
    )
    .max(PLANNER_MAX_NEW_STEPS * 2),
  explanation: z.string().trim().min(1).max(600),
});

export type PlannerProposal = z.infer<typeof proposalSchema>;

export interface PlaybookSubgraphPlan {
  /** New steps only. The author's existing steps are not repeated. */
  nodes: PlaybookGraphNode[];
  /** New connections, including the connection from the selected step. */
  edges: PlaybookGraphEdge[];
  /** Problems left after the repair pass. Empty when the plan passes every publish guard. */
  issues: PlaybookDryRunIssue[];
  explanation: string;
  /** How many model passes ran: 1 for a clean first answer, 2 after a repair. */
  passes: number;
}

export interface PlanPlaybookSubgraphInput {
  project: string;
  userId: string;
  goal: string;
  graph: PlaybookGraph;
  selectedNodeId?: string;
}

function clip(value: string, maxChars: number): string {
  return value.length <= maxChars ? value : `${value.slice(0, maxChars - 1)}…`;
}

/** Parses the model reply against the proposal schema. Returns the error text when it fails. */
export function parsePlannerProposal(
  text: string
): { ok: true; proposal: PlannerProposal } | { ok: false; error: string } {
  const result = proposalSchema.safeParse(parseModelJsonReply(text));
  if (!result.success) return { ok: false, error: result.error.message };
  return { ok: true, proposal: result.data };
}

/** Lists the step types an author can add, with their input contracts. */
export function describeAddableSteps(): string {
  const items = listPlaybookStepPaletteItems({ retireConnector: true }).filter(
    (item) => item.addable && !item.unavailableReason
  );
  return items
    .map(
      (item) =>
        `- ${item.stepType} (side effect: ${item.sideEffect}): input ${clip(
          JSON.stringify(item.inputJsonSchema),
          MAX_SCHEMA_CHARS
        )}`
    )
    .join('\n');
}

/** Lists Skills the author can point an agent step at. Base Skills come first. */
export function describeSkills(skills: PlaybookSkillOption[]): string {
  const runnable = skills
    .filter((skill) => skill.runnable)
    .slice(0, MAX_SKILLS_IN_PROMPT);
  if (runnable.length === 0)
    return '- none. Agent steps then follow the prompt only.';
  return runnable
    .map((skill) => `- ${skill.path}: ${skill.name}. ${skill.description}`)
    .join('\n');
}

async function loadSkills(project: string): Promise<PlaybookSkillOption[]> {
  const [base, mine] = await Promise.all([
    listPlaybookSkillOptions().catch((error: unknown) => {
      console.warn('[playbook-planner] base Skills unavailable:', error);
      return [] as PlaybookSkillOption[];
    }),
    listProjectPlaybookSkillOptions(project).catch((error: unknown) => {
      console.warn('[playbook-planner] project Skills unavailable:', error);
      return [] as PlaybookSkillOption[];
    }),
  ]);
  return [...base, ...mine];
}

interface PlannerPromptInput {
  goal: string;
  graph: PlaybookGraph;
  selectedNodeId?: string;
  stepsText: string;
  skillsText: string;
  previous?: { reply: string; issues: string[] };
}

export function buildPlannerPrompt(input: PlannerPromptInput): string {
  const lines = [
    'You plan part of an Apex Playbook. A Playbook is a fixed sequence of steps, with approval',
    'gates that a person must pass before any step that changes a system outside Apex.',
    '',
    'Propose new steps and connections for the author goal below. Rules:',
    `- At most ${PLANNER_MAX_NEW_STEPS} new steps.`,
    '- Use only the step types listed under "Step types". Give each step a title and a config that',
    '  matches its input contract.',
    '- Give each new step a lowercase id with letters, digits, and hyphens. Do not reuse an id that',
    '  the current draft already has.',
    '- A step that changes a system outside Apex must come after an approval-gate on every path.',
    '- Agent steps (cursor-agent) read only. Reference an earlier step output as',
    '  ${steps.<step-id>.<field>}, and only for a step that comes before it.',
    '- Use only the Skills listed under "Skills". Leave skillPath out when none fits.',
    '',
    'Reply with one JSON object with keys "nodes" (array of {id, stepType, title, config}),',
    '"edges" (array of {from, to, condition?}), and "explanation" (one or two sentences).',
    'Reply with the JSON object only. Do not add a code fence or any other text.',
    '',
    `Author goal: ${input.goal.trim()}`,
    input.selectedNodeId
      ? `The author selected step "${input.selectedNodeId}". New steps attach after it.`
      : 'No step is selected. The new steps stand on their own.',
    '',
    'Step types:',
    input.stepsText,
    '',
    'Skills:',
    input.skillsText,
    '',
    'Current draft:',
    summarizeGraphForOverview(input.graph),
  ];
  if (input.previous) {
    lines.push(
      '',
      'Your previous reply had these problems. Fix every one and reply with the full JSON again:',
      ...input.previous.issues.map((issue) => `- ${issue}`),
      'Previous reply:',
      input.previous.reply
    );
  }
  return lines.join('\n');
}

function issueKey(issue: PlaybookDryRunIssue): string {
  return `${issue.nodeId}|${issue.kind}|${issue.message}|${issue.edge?.from ?? ''}>${issue.edge?.to ?? ''}`;
}

function formatIssue(issue: PlaybookDryRunIssue): string {
  return `${issue.nodeId ? `Step "${issue.nodeId}": ` : ''}${issue.message}`;
}

interface MergedProposal {
  candidate: PlaybookGraph;
  newNodes: PlaybookGraphNode[];
  newEdges: PlaybookGraphEdge[];
  /** Problems found while merging, such as a connection to a step the proposal did not name. */
  issues: PlaybookDryRunIssue[];
}

/**
 * Adds the proposal to the draft. Ids the draft already uses are renamed. A connection to a step
 * that the proposal did not name is dropped and reported. The selected step gets an edge into
 * every new step that has no earlier step in the proposal.
 */
export function mergeProposal(
  base: PlaybookGraph,
  proposal: PlannerProposal,
  selectedNodeId?: string
): MergedProposal {
  const used = new Set(base.nodes.map((node) => node.id));
  const idMap = new Map<string, string>();
  for (const node of proposal.nodes) {
    if (idMap.has(node.id)) continue;
    let id = node.id;
    for (let suffix = 2; used.has(id); suffix += 1) id = `${node.id}-${suffix}`;
    used.add(id);
    idMap.set(node.id, id);
  }

  const issues: PlaybookDryRunIssue[] = [];
  const newNodes: PlaybookGraphNode[] = proposal.nodes.map((node) => ({
    id: idMap.get(node.id)!,
    stepType: node.stepType,
    title: node.title,
    config: node.config ?? {},
  }));

  const newEdges: PlaybookGraphEdge[] = [];
  for (const edge of proposal.edges) {
    const from = idMap.get(edge.from);
    const to = idMap.get(edge.to);
    if (!from || !to) {
      issues.push({
        nodeId: '',
        kind: 'graph',
        message: `The connection from "${edge.from}" to "${edge.to}" names a step that is not in the plan.`,
      });
      continue;
    }
    newEdges.push({
      from,
      to,
      ...(edge.condition ? { condition: edge.condition } : {}),
    });
  }

  const hasInbound = new Set(newEdges.map((edge) => edge.to));
  const attachTo =
    selectedNodeId && base.nodes.some((node) => node.id === selectedNodeId)
      ? selectedNodeId
      : undefined;
  const connectEdges: PlaybookGraphEdge[] = attachTo
    ? newNodes
        .filter((node) => !hasInbound.has(node.id))
        .map((node) => ({ from: attachTo, to: node.id }))
    : [];

  return {
    candidate: {
      nodes: [...base.nodes, ...newNodes],
      edges: [...base.edges, ...newEdges, ...connectEdges],
    },
    newNodes,
    newEdges: [...newEdges, ...connectEdges],
    issues,
  };
}

/** Issues the merged graph has that the draft did not already have. */
export function newGraphIssues(
  base: PlaybookGraph,
  candidate: PlaybookGraph
): PlaybookDryRunIssue[] {
  const existing = new Set(collectGraphIssues(base).map(issueKey));
  return collectGraphIssues(candidate).filter(
    (issue) => !existing.has(issueKey(issue))
  );
}

/**
 * Asks the model for a plan, checks it, and repairs it once when the check fails. Throws when the
 * model cannot produce a reply that parses at all.
 */
export async function planPlaybookSubgraph(
  input: PlanPlaybookSubgraphInput
): Promise<PlaybookSubgraphPlan> {
  const skills = await loadSkills(input.project);
  const stepsText = describeAddableSteps();
  const skillsText = describeSkills(skills);
  const usage = {
    feature: 'playbook-planner' as const,
    project: input.project,
    userId: input.userId,
  };

  let previous: { reply: string; issues: string[] } | undefined;
  let lastPlan: PlaybookSubgraphPlan | undefined;

  for (let pass = 1; pass <= MAX_PLANNER_PASSES; pass += 1) {
    const reply = await invokeBedrockText(
      buildPlannerPrompt({
        goal: input.goal,
        graph: input.graph,
        selectedNodeId: input.selectedNodeId,
        stepsText,
        skillsText,
        previous,
      }),
      usage,
      { maxTokens: PLANNER_MAX_TOKENS }
    );

    const parsed = parsePlannerProposal(reply);
    if (!parsed.ok) {
      previous = {
        reply,
        issues: [
          `The reply did not match the required JSON shape: ${parsed.error}`,
        ],
      };
      continue;
    }

    const merged = mergeProposal(
      input.graph,
      parsed.proposal,
      input.selectedNodeId
    );
    const issues = [
      ...merged.issues,
      ...newGraphIssues(input.graph, merged.candidate),
    ];
    lastPlan = {
      nodes: merged.newNodes,
      edges: merged.newEdges,
      issues,
      explanation: parsed.proposal.explanation,
      passes: pass,
    };
    if (issues.length === 0) return lastPlan;
    previous = { reply, issues: issues.map(formatIssue) };
  }

  if (lastPlan) return lastPlan;
  throw new PlaybookPlannerError(
    'The planner did not return a plan Apex could read. Try again with a shorter goal.'
  );
}
