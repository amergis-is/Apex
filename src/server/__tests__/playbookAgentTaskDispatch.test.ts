/**
 * The Agent task is one step type (`cursor-agent`). Its Skill decides how it runs:
 * an interactive Skill opens a chat with an assignee, any other Skill (or none) runs on its own.
 *
 * These tests cover the adapter's choice. The chat itself is covered in `playbookAgentTaskChat.test.ts`.
 */
const enqueue = jest.fn();
jest.mock('../services/agentRunLifecycleService', () => ({ enqueue: (...a: unknown[]) => enqueue(...a) }));

const createThread = jest.fn();
const prepareBackgroundWorkflowTurn = jest.fn();
jest.mock('../services/chatAgentService', () => ({
  createThread: (...a: unknown[]) => createThread(...a),
  getThread: jest.fn().mockResolvedValue(null),
  prepareBackgroundWorkflowTurn: (...a: unknown[]) => prepareBackgroundWorkflowTurn(...a),
}));

const isFeatureEnabled = jest.fn();
jest.mock('../services/featureFlagService', () => ({
  isFeatureEnabled: (...a: unknown[]) => isFeatureEnabled(...a),
}));

const routeBackgroundWorkflow = jest.fn();
jest.mock('../services/backgroundWorkflowRouter', () => ({
  routeBackgroundWorkflow: (...a: unknown[]) => routeBackgroundWorkflow(...a),
}));

const getSkillConfig = jest.fn();
jest.mock('../services/projectSettingsService', () => ({
  getSkillConfig: (...a: unknown[]) => getSkillConfig(...a),
}));

jest.mock('../db/drizzle', () => ({ db: {} }));

const workItemPromptSection = jest.fn();
jest.mock('../services/playbookSteps/workItemContext', () => ({
  workItemPromptSection: (...a: unknown[]) => workItemPromptSection(...a),
}));

const suspendStepRun = jest.fn().mockResolvedValue(undefined);
jest.mock('../services/playbookSteps/stepRuns', () => ({
  ...jest.requireActual('../services/playbookSteps/stepRuns'),
  suspendStepRun: (...a: unknown[]) => suspendStepRun(...a),
  failStepRun: jest.fn().mockResolvedValue(undefined),
  failStepRunForHuman: jest.fn().mockResolvedValue(true),
}));

const startAgentTaskChat = jest.fn();
jest.mock('../services/playbookSteps/agentTaskChat', () => ({
  startAgentTaskChat: (...a: unknown[]) => startAgentTaskChat(...a),
}));

const skillContents = new Map<string, string>();
jest.mock('../services/playbookExecutionCapabilityService', () => ({
  ...jest.requireActual('../services/playbookExecutionCapabilityService'),
  loadPlaybookSkillContent: async (skillPath: string) => {
    const found = skillContents.get(skillPath);
    if (found !== undefined) return found;
    // The built-in default Skill used when no path is named comes from the real loader.
    return jest.requireActual('../services/playbookExecutionCapabilityService')
      .loadPlaybookSkillContent(skillPath);
  },
  loadPlaybookSkillCompanions: async () => [],
}));

import { executeCursorAgentStep } from '../services/playbookSteps/cursorAgentAdapter';
import type { PlaybookStepExecutionContext } from '../services/playbookSteps/stepRuns';
import type { PlaybookGraph } from '../../shared/types/playbook';

const INTERACTIVE_PATH = 'foundation-skills/foundation/review-with-me/SKILL.md';
const AUTONOMOUS_PATH = 'foundation-skills/foundation/scan/SKILL.md';
const UNDECLARED_PATH = 'foundation-skills/foundation/plain/SKILL.md';
const BROKEN_PATH = 'foundation-skills/foundation/broken/SKILL.md';

const frontmatter = (extra: string) =>
  `---\nname: a-skill\ndescription: A skill.\n${extra}---\nBody`;

beforeEach(() => {
  jest.clearAllMocks();
  skillContents.clear();
  skillContents.set(INTERACTIVE_PATH, frontmatter('metadata:\n  apex:\n    skill-type: interactive\n    output-kind: report@1\n'));
  skillContents.set(AUTONOMOUS_PATH, frontmatter('metadata:\n  apex:\n    skill-type: autonomous\n'));
  skillContents.set(UNDECLARED_PATH, frontmatter(''));
  skillContents.set(BROKEN_PATH, 'no frontmatter at all');
  createThread.mockResolvedValue({ id: 'thread-1', workspaceDir: '/tmp/threads/thread-1' });
  getSkillConfig.mockResolvedValue({ skillRepo: 'apex/ai-pilot', skillBranch: 'main', skillProvider: 'github', defaultModel: 'claude-4' });
  enqueue.mockResolvedValue({ runId: 'agent-run-1' });
  isFeatureEnabled.mockResolvedValue(false);
  workItemPromptSection.mockResolvedValue(null);
  startAgentTaskChat.mockResolvedValue({ kind: 'suspended', expiresAt: '2030-01-01T00:00:00.000Z' });
});

function context(
  config: Record<string, unknown>,
  graph?: PlaybookGraph,
): PlaybookStepExecutionContext {
  return {
    runId: 'run-1',
    stepRunId: 'step-run-1',
    stepId: 'draft',
    stepType: 'cursor-agent',
    project: 'Apex',
    initiatorUserId: 'initiator-oid',
    config: { prompt: 'Review the draft', ...config },
    ...(graph ? { graph } : {}),
  };
}

describe('cursor-agent always runs autonomously regardless of skill frontmatter', () => {
  it('ignores legacy skill-type: interactive on a cursor-agent node and enqueues an autonomous run', async () => {
    const outcome = await executeCursorAgentStep(
      context({ skillPath: INTERACTIVE_PATH }),
    );

    expect(startAgentTaskChat).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(createThread).toHaveBeenCalledTimes(1);
    expect(suspendStepRun).toHaveBeenCalledWith(expect.objectContaining({ agentRunId: 'agent-run-1' }));
    expect(outcome).toMatchObject({ kind: 'suspended', agentRunId: 'agent-run-1' });
  });

  it('refuses a multi-day deadline on an autonomous cursor-agent node', async () => {
    const threeDays = 3 * 24 * 60 * 60 * 1000;

    await expect(
      executeCursorAgentStep(
        context({ skillPath: INTERACTIVE_PATH, deadlineMs: threeDays }),
      ),
    ).rejects.toThrow(/60-minute limit/);
  });

  it('still refuses a Skill whose bytes no longer match the policy frozen at publish', async () => {
    const graph = {
      nodes: [{
        id: 'draft',
        stepType: 'cursor-agent',
        config: {},
        agentPolicy: {
          schemaVersion: 1,
          resolverVersion: 1,
          executionProfile: 'repository-read-only',
          capabilities: ['repository-read', 'network-read'],
          skill: { path: INTERACTIVE_PATH, sha256: 'not-the-real-hash' },
          mcpServers: [],
          localAgent: { cwdMode: 'scratch', allowBuiltinWrites: false, customTools: 'none' },
          enforcement: 'enforce',
          resolvedAt: '2026-01-01T00:00:00.000Z',
        },
      }],
      edges: [],
    } as unknown as PlaybookGraph;

    await expect(
      executeCursorAgentStep(context({ skillPath: INTERACTIVE_PATH }, graph)),
    ).rejects.toThrow(/no longer matches its Skill/);
    expect(startAgentTaskChat).not.toHaveBeenCalled();
  });
});

describe('any other Skill runs the agent on its own, as before', () => {
  it.each([
    ['a Skill that declares autonomous', AUTONOMOUS_PATH],
    ['a Skill that declares no type', UNDECLARED_PATH],
    ['a Skill whose frontmatter cannot be read', BROKEN_PATH],
  ])('enqueues an agent run for %s', async (_label, skillPath) => {
    const outcome = await executeCursorAgentStep(context({ skillPath }));

    expect(startAgentTaskChat).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(createThread.mock.calls[0][0]).toBe('initiator-oid');
    expect(suspendStepRun).toHaveBeenCalledWith(expect.objectContaining({ agentRunId: 'agent-run-1' }));
    expect(outcome).toMatchObject({ kind: 'suspended', agentRunId: 'agent-run-1' });
  });

  it.each([
    ['a Skill that declares autonomous', AUTONOMOUS_PATH],
    ['no Skill', undefined],
  ])('gives the agent the step prompt, its outcome line and the work item for %s', async (_label, skillPath) => {
    workItemPromptSection.mockResolvedValue('## Azure DevOps work item 7\n\n**Title:** Clock-in fails');

    await executeCursorAgentStep(
      context({ ...(skillPath ? { skillPath } : {}), prompt: 'Summarise the failure.', outcomes: ['fixed', 'blocked'] }),
    );

    const expected =
      'Summarise the failure.\n\nWhen you finish, end your reply with one line in exactly this form, choosing the result that fits best:\nOUTCOME: <one of: fixed | blocked>\n\n## Azure DevOps work item 7\n\n**Title:** Clock-in fails';
    expect(enqueue.mock.calls[0][0].snapshot.prompt).toBe(expected);
    expect(createThread.mock.calls[0][1].freeformContext).toBe(expected);
  });

  it('hands the same prompt to the isolated V2 document worker when V2 transport is enabled', async () => {
    isFeatureEnabled.mockResolvedValue(true);
    prepareBackgroundWorkflowTurn.mockResolvedValue({
      prompt: 'Summarise the failure.',
      skillPath: AUTONOMOUS_PATH,
      skillContent: 'body',
      model: 'claude-4',
      groundedSha: 'a'.repeat(40),
    });
    routeBackgroundWorkflow.mockResolvedValue({ route: 'worker', runId: 'v2-run-1' });

    await executeCursorAgentStep(context({ skillPath: AUTONOMOUS_PATH, prompt: 'Summarise the failure.' }));

    expect(enqueue).not.toHaveBeenCalled();
    expect(routeBackgroundWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowClass: 'playbook-step',
        threadId: 'thread-1',
      }),
    );
    const prepared = await routeBackgroundWorkflow.mock.calls[0][0].prepareWorker();
    expect(prepareBackgroundWorkflowTurn).toHaveBeenCalledWith('thread-1', 'Summarise the failure.');
    expect(prepared.prompt).toMatch(/^Summarise the failure\.\n\n## Repository commit/);
    expect(prepared.prompt).toContain('a'.repeat(40));
  });

  it('reads the commit the step names instead of the project branch', async () => {
    isFeatureEnabled.mockResolvedValue(true);
    prepareBackgroundWorkflowTurn.mockResolvedValue({
      prompt: 'Review it.', skillPath: AUTONOMOUS_PATH, skillContent: 'body', model: 'claude-4', groundedSha: 'a'.repeat(40),
    });
    routeBackgroundWorkflow.mockResolvedValue({ route: 'worker', runId: 'v2-run-1' });

    await executeCursorAgentStep(context({ skillPath: AUTONOMOUS_PATH, prompt: 'Review it.', repositoryRef: 'b'.repeat(40) }));

    const prepared = await routeBackgroundWorkflow.mock.lastCall![0].prepareWorker();
    expect(prepared.groundedSha).toBe('b'.repeat(40));
  });

  it('reads the commit the run pinned, unless the step names its own', async () => {
    isFeatureEnabled.mockResolvedValue(true);
    prepareBackgroundWorkflowTurn.mockResolvedValue({
      prompt: 'Review it.', skillPath: AUTONOMOUS_PATH, skillContent: 'body', model: 'claude-4', groundedSha: 'a'.repeat(40),
    });
    routeBackgroundWorkflow.mockResolvedValue({ route: 'worker', runId: 'v2-run-1' });
    const runContext = {
      promptSection: '## Run notes',
      pin: { repository: { provider: 'ado' as const, project: 'P', repo: 'r', branch: 'main' }, sha: 'c'.repeat(40) },
    };

    for (const [repositoryRef, expected] of [[undefined, 'c'], ['b'.repeat(40), 'b']] as const) {
      await executeCursorAgentStep({
        ...context({ skillPath: AUTONOMOUS_PATH, prompt: 'Review it.', ...(repositoryRef ? { repositoryRef } : {}) }), runContext,
      });
      const prepared = await routeBackgroundWorkflow.mock.lastCall![0].prepareWorker();
      expect(prepared.groundedSha).toBe(expected.repeat(40));
      expect(prepareBackgroundWorkflowTurn).toHaveBeenLastCalledWith('thread-1', 'Review it.\n\n## Run notes');
    }
  });

  it('runs on its own when no Skill is named (the default is non-interactive)', async () => {
    await executeCursorAgentStep(context({}));

    expect(startAgentTaskChat).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('ignores an assignee left on the node by an earlier Skill choice', async () => {
    await executeCursorAgentStep(context({ skillPath: AUTONOMOUS_PATH, assigneeUserId: 'assignee-1' }));

    expect(startAgentTaskChat).not.toHaveBeenCalled();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(createThread.mock.calls[0][0]).toBe('initiator-oid');
  });

  it('keeps the 60-minute ceiling for an autonomous deadline', async () => {
    await expect(
      executeCursorAgentStep(context({ skillPath: AUTONOMOUS_PATH, deadlineMs: 2 * 60 * 60 * 1000 })),
    ).rejects.toThrow(/not exceed/);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('lets an autonomous deadline be shorter than 60 minutes', async () => {
    await executeCursorAgentStep(context({ skillPath: AUTONOMOUS_PATH, deadlineMs: 10 * 60 * 1000 }));

    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});

describe('the mode is chosen after the checks every Agent task shares', () => {
  it('refuses a non-read MCP profile before choosing a mode', async () => {
    await expect(
      executeCursorAgentStep(context({ skillPath: INTERACTIVE_PATH, mcpProfile: 'repository-write' })),
    ).rejects.toThrow();
    expect(startAgentTaskChat).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });
});
