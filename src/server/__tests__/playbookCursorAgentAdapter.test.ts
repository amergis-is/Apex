/**
 * TBI-017 — the `cursor-agent` adapter.
 *
 * Covers VT-09 (enqueue with the right class and initiator, correlation written, step suspended),
 * VT-10 (a rejected enqueue leaves no correlation row) and VT-12 (it returns in the same tick, with
 * no await on completion). VT-11 — kill the process after enqueue and find the step still
 * suspended — needs a real database and a real process, so it lives in the integration suite.
 *
 * VT-12 is the one worth reading carefully. "Does not await completion" is not directly observable,
 * so it is approached from two sides: the agent run is never resolved during the call, and the
 * adapter's source contains no await on anything that would settle only when the run finishes.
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

const readRemoteBranchTip = jest.fn();
const readRemoteDefaultBranchTip = jest.fn();
jest.mock('../services/repoCacheService', () => ({
  readRemoteBranchTip: (...a: unknown[]) => readRemoteBranchTip(...a),
  readRemoteDefaultBranchTip: (...a: unknown[]) => readRemoteDefaultBranchTip(...a),
}));

const getSkillConfig = jest.fn();
jest.mock('../services/projectSettingsService', () => ({
  getSkillConfig: (...a: unknown[]) => getSkillConfig(...a),
}));

// Stubbed so that pulling in the real stepRuns module below does not open a database connection.
jest.mock('../db/drizzle', () => ({ db: {} }));

const workItemPromptSection = jest.fn();
jest.mock('../services/playbookSteps/workItemContext', () => ({
  workItemPromptSection: (...a: unknown[]) => workItemPromptSection(...a),
}));

const suspendStepRun = jest.fn().mockResolvedValue(undefined);
const failStepRun = jest.fn().mockResolvedValue(undefined);
const failStepRunForHuman = jest.fn().mockResolvedValue(true);
jest.mock('../services/playbookSteps/stepRuns', () => ({
  ...jest.requireActual('../services/playbookSteps/stepRuns'),
  suspendStepRun: (...a: unknown[]) => suspendStepRun(...a),
  failStepRun: (...a: unknown[]) => failStepRun(...a),
  failStepRunForHuman: (...a: unknown[]) => failStepRunForHuman(...a),
}));

import fs from 'fs';
import path from 'path';
import { executeCursorAgentStep } from '../services/playbookSteps/cursorAgentAdapter';
import type { PlaybookStepExecutionContext } from '../services/playbookSteps/stepRuns';

const INITIATOR = 'initiator-oid';
const ALLOWED_SKILL = '.cursor/skills/app-knowledge/SKILL.md';

function context(
  overrides: Partial<Record<string, unknown>> = {}
): PlaybookStepExecutionContext {
  return {
    runId: 'run-1',
    stepRunId: 'step-run-1',
    stepId: 'draft',
    stepType: 'cursor-agent',
    project: 'Apex',
    initiatorUserId: INITIATOR,
    config: { skillPath: ALLOWED_SKILL, prompt: 'Summarise the design docs', ...overrides },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  createThread.mockResolvedValue({ id: 'thread-1', workspaceDir: '/tmp/threads/thread-1' });
  getSkillConfig.mockResolvedValue({
    skillRepo: 'apex/ai-pilot',
    skillBranch: 'main',
    skillProvider: 'github',
    defaultModel: 'claude-4',
  });
  enqueue.mockResolvedValue({ runId: 'agent-run-1' });
  isFeatureEnabled.mockResolvedValue(false);
  workItemPromptSection.mockResolvedValue(null);
});

describe('work item in the prompt', () => {
  it('appends the run work item so the worker needs no Azure DevOps credential', async () => {
    workItemPromptSection.mockResolvedValue('## Azure DevOps work item 60597\n\n**Title:** Clock-in fails');

    await executeCursorAgentStep(context());

    expect(enqueue.mock.calls[0][0].snapshot.prompt).toBe(
      'Summarise the design docs\n\n## Azure DevOps work item 60597\n\n**Title:** Clock-in fails'
    );
  });

  it('leaves the prompt alone when the run names no work item', async () => {
    await executeCursorAgentStep(context());

    expect(enqueue.mock.calls[0][0].snapshot.prompt).toBe('Summarise the design docs');
  });

  it('still runs the step, and tells the agent, when Azure DevOps cannot be read', async () => {
    workItemPromptSection.mockRejectedValue(new Error('Work item 60597 was not found in Azure DevOps.'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    await executeCursorAgentStep(context());

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0][0].snapshot.prompt).toContain(
      'Apex could not read the work item for this run: Work item 60597 was not found in Azure DevOps.'
    );
    warn.mockRestore();
  });
});

describe('VT-09 — enqueue, correlate, suspend', () => {
  it('enqueues on the background lane as the run initiator', async () => {
    await executeCursorAgentStep(context());

    expect(enqueue).toHaveBeenCalledTimes(1);
    const input = enqueue.mock.calls[0][0];
    expect(input.lane).toBe('background');
    expect(input.projectId).toBe('Apex');
    expect(input.snapshot.workflowClass).toBe('playbook-step');
    expect(input.snapshot.skillPath).toBe(ALLOWED_SKILL);
    // BR-003: the thread is created as the initiator, so the run acts as them.
    expect(createThread.mock.calls[0][0]).toBe(INITIATOR);
  });

  it('creates its own thread and never starts a turn on it', async () => {
    await executeCursorAgentStep(context());

    // Thread-per-step: chat_threads.active_run_id holds one run, so a shared thread would collide
    // the moment two agent steps ran at once.
    expect(createThread).toHaveBeenCalledTimes(1);
    expect(createThread.mock.calls[0][2]).toEqual({ skipAutoKickoff: true });
  });

  it('passes the server-verified MCP profile into the isolated thread', async () => {
    await executeCursorAgentStep(context({ mcpProfile: 'repository-read-only' }));

    expect(createThread.mock.calls[0][1]).toEqual(expect.objectContaining({
      playbookMcpProfile: 'repository-read-only',
    }));
  });

  it('writes the correlation from the id enqueue returned, and suspends', async () => {
    const outcome = await executeCursorAgentStep(context());

    expect(suspendStepRun).toHaveBeenCalledWith(
      expect.objectContaining({ stepRunId: 'step-run-1', agentRunId: 'agent-run-1' })
    );
    expect(outcome).toMatchObject({ kind: 'suspended', agentRunId: 'agent-run-1' });
  });

  it('gives the step a later deadline than the agent run it watches', async () => {
    const outcome = await executeCursorAgentStep(context());

    const agentTimeout = Date.parse(enqueue.mock.calls[0][0].timeoutAt);
    const stepDeadline = Date.parse(
      (outcome as { kind: 'suspended'; expiresAt: string }).expiresAt
    );

    // Otherwise the sweep could expire a step in the same instant its agent run went terminal, and
    // the same event would read as "expired" or "failed" depending on which won.
    expect(stepDeadline).toBeGreaterThan(agentTimeout);
  });

  it('does not refuse the investigation Skill for being unnamed by a list', async () => {
    await executeCursorAgentStep(
      context({ skillPath: 'foundation-skills/foundation/maxview-incident-investigation/SKILL.md' })
    ).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toMatch(/may not run Skill/);
    });
  });
});
describe('VT-10 — a rejected enqueue leaves nothing dangling', () => {
  it('writes no correlation row and lets a read-only agent be retried', async () => {
    enqueue.mockRejectedValue(new Error('admission refused'));

    await expect(executeCursorAgentStep(context())).rejects.toMatchObject({
      name: 'PlaybookStepBlockedError', message: 'admission refused',
    });

    expect(suspendStepRun).not.toHaveBeenCalled();
    expect(failStepRun).not.toHaveBeenCalled();
  });

  it('fails the step for an agent that may write outside Apex', async () => {
    enqueue.mockRejectedValue(new Error('admission refused'));
    const writing = context();
    writing.config = { ...writing.config, allowExternalWrites: true };

    await expect(executeCursorAgentStep(writing)).rejects.toThrow('admission refused');

    expect(failStepRun).toHaveBeenCalledWith(
      expect.objectContaining({ stepRunId: 'step-run-1', reason: 'admission refused' })
    );
  });
});
describe('VT-12 — it does not wait for the agent', () => {
  it('returns without the agent run ever settling', async () => {
    let agentFinished = false;
    // Stands in for the agent run: a promise that never settles. If the adapter awaited completion
    // in any form, the call below could not return. A pending promise rather than a timer, so the
    // test does not leave the event loop alive after it passes.
    const agentRunNeverFinishes = new Promise<void>(() => {});
    enqueue.mockImplementation(async () => {
      void agentRunNeverFinishes.then(() => {
        agentFinished = true;
      });
      return { runId: 'agent-run-1' };
    });

    const outcome = await executeCursorAgentStep(context());

    expect(outcome.kind).toBe('suspended');
    expect(agentFinished).toBe(false);
  });

  it('contains no await on agent-run completion in its source', () => {
    /*
     * The behavioural test above proves the adapter returns; it cannot prove that nobody later adds
     * a "just wait a moment for the result" await that happens to resolve quickly in tests. This
     * reads the file. Crude, and the crudeness is the point: the rule is about what the code may
     * contain, not only what it currently does.
     */
    const source = fs.readFileSync(
      path.resolve(__dirname, '../services/playbookSteps/cursorAgentAdapter.ts'),
      'utf8'
    );
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

    for (const forbidden of [
      'waitForAgentRun',
      'awaitCompletion',
      'pollUntil',
      'getAgentRunResult',
      'onTerminal',
    ]) {
      expect(code).not.toContain(forbidden);
    }
  });
});

describe('ai-runs-v2-transport', () => {
  beforeEach(() => {
    isFeatureEnabled.mockResolvedValue(true);
    prepareBackgroundWorkflowTurn.mockResolvedValue({
      prompt: 'prepared prompt',
      skillPath: ALLOWED_SKILL,
      skillContent: 'catalog copy',
      model: 'claude-4',
      groundedSha: 'a'.repeat(40),
    });
    routeBackgroundWorkflow.mockResolvedValue({ route: 'worker', runId: 'v2-run-1' });
  });

  it('keeps the V1 enqueue when the flag is off', async () => {
    isFeatureEnabled.mockResolvedValue(false);

    await executeCursorAgentStep(context());

    expect(enqueue).toHaveBeenCalled();
    expect(routeBackgroundWorkflow).not.toHaveBeenCalled();
  });

  it('keeps the V1 enqueue when the flag cannot be read', async () => {
    isFeatureEnabled.mockRejectedValue(new Error('flag store down'));

    await executeCursorAgentStep(context());

    expect(enqueue).toHaveBeenCalled();
    expect(routeBackgroundWorkflow).not.toHaveBeenCalled();
  });

  it('routes the step onto the isolated V2 document worker as playbook-step and suspends on its run id', async () => {
    const outcome = await executeCursorAgentStep(context());

    expect(enqueue).not.toHaveBeenCalled();
    expect(routeBackgroundWorkflow).toHaveBeenCalledWith(expect.objectContaining({
      userId: INITIATOR,
      workflowClass: 'playbook-step',
      threadId: 'thread-1',
      destinationRun: { runType: 'chat', runId: 'thread-1', project: 'Apex' },
    }));
    const routed = routeBackgroundWorkflow.mock.calls[0][0];
    expect(routed.agentRunId).toEqual(expect.any(String));
    expect(routed.agentRunId).not.toBe('thread-1');
    expect(suspendStepRun).toHaveBeenCalledWith(expect.objectContaining({
      stepRunId: 'step-run-1',
      agentRunId: 'v2-run-1',
    }));
    expect(outcome).toEqual(expect.objectContaining({ kind: 'suspended', agentRunId: 'v2-run-1' }));
  });

  it('freezes the pinned Skill bytes and capability policy into the V2 document worker payload', async () => {
    await executeCursorAgentStep(context());
    const routed = routeBackgroundWorkflow.mock.calls[0][0];
    const prepared = await routed.prepareWorker();

    expect(prepared.model).toBe('claude-4');
    expect(routed.playbookAgentPolicy).toBeDefined();
    expect(prepared.skillPath).toBe(routed.playbookAgentPolicy.skill.path);
    expect(prepared.skillSha256).toBe(routed.playbookAgentPolicy.skill.sha256);
    expect(prepared.skillContent.length).toBeGreaterThan(0);
  });

  describe('when preparation found no commit', () => {
    beforeEach(() => {
      jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      prepareBackgroundWorkflowTurn.mockResolvedValue({
        prompt: 'prepared prompt',
        skillPath: ALLOWED_SKILL,
        skillContent: 'catalog copy',
        model: 'claude-4',
      });
      readRemoteBranchTip.mockResolvedValue(null);
      readRemoteDefaultBranchTip.mockResolvedValue(null);
    });

    afterEach(() => jest.restoreAllMocks());

    it('hands the worker the default branch commit when the skill branch was deleted', async () => {
      const sha = 'b'.repeat(40);
      readRemoteDefaultBranchTip.mockResolvedValue({ branch: 'development', sha });

      await executeCursorAgentStep(context());
      const prepared = await routeBackgroundWorkflow.mock.calls[0][0].prepareWorker();

      expect(prepared.groundedSha).toBe(sha);
      expect(prepared.prompt).toContain('prepared prompt');
      expect(prepared.prompt).toContain('default branch "development"');
    });

    it('fails the step with the reason instead of running the agent without repository tools', async () => {
      // As the router does: a preparation that throws ends in a failed route.
      routeBackgroundWorkflow.mockImplementation(
        async (input: { prepareWorker(): Promise<unknown> }) => {
          await input.prepareWorker().catch(() => undefined);
          return { route: 'failed', reason: 'worker-preparation-failed' };
        },
      );

      await executeCursorAgentStep(context());

      expect(suspendStepRun).not.toHaveBeenCalled();
      expect(failStepRunForHuman).toHaveBeenCalledWith({
        stepRunId: 'step-run-1',
        reason: expect.stringContaining('Branch "main" does not exist'),
      });
    });

    it('does not look for a commit when the project has no repository', async () => {
      getSkillConfig.mockResolvedValue(null);

      await executeCursorAgentStep(context({ model: 'claude-4' }));
      await routeBackgroundWorkflow.mock.calls[0][0].prepareWorker();

      expect(readRemoteBranchTip).not.toHaveBeenCalled();
    });
  });

  it('fails the step as retryable instead of running in process when V2 routing does not reach a worker', async () => {
    routeBackgroundWorkflow.mockResolvedValue({ route: 'in-process' });

    const outcome = await executeCursorAgentStep(context());

    expect(enqueue).not.toHaveBeenCalled();
    expect(suspendStepRun).not.toHaveBeenCalled();
    expect(failStepRun).not.toHaveBeenCalled();
    expect(failStepRunForHuman).toHaveBeenCalledWith(expect.objectContaining({
      stepRunId: 'step-run-1',
    }));
    expect(outcome).toEqual(expect.objectContaining({ kind: 'suspended' }));
    expect(outcome).not.toHaveProperty('agentRunId');
  });
});
