jest.mock('../db', () => ({ __esModule: true, default: { end: jest.fn(), on: jest.fn() } }));

import {
  buildPlaybookRunUsageRollup,
  extractThreadIdFromStepOutput,
} from '../services/playbookRunUsageService';

describe('playbookRunUsageService', () => {
  it('extracts threadId from interactive step output drafts', () => {
    expect(extractThreadIdFromStepOutput({ threadId: 'thread-123' })).toBe('thread-123');
    expect(extractThreadIdFromStepOutput({})).toBeNull();
    expect(extractThreadIdFromStepOutput(null)).toBeNull();
  });

  it('aggregates, deduplicates, and labels per-step costs accurately for one Playbook run', () => {
    const rollup = buildPlaybookRunUsageRollup({
      events: [
        {
          id: 'ev-1',
          runId: 'agent-1',
          threadId: 'thread-1',
          feature: 'chat',
          skillPath: null,
          modelId: 'claude-4.5-sonnet',
          effort: 'medium',
          inputTokens: 1000,
          outputTokens: 500,
          cacheReadTokens: 200,
          costUsd: '0.0125',
          costSource: 'computed',
          durationMs: 4000,
          createdAt: '2026-12-10T10:00:00.000Z',
        },
        // Duplicate event id should not be double-counted.
        {
          id: 'ev-1',
          runId: 'agent-1',
          threadId: 'thread-1',
          feature: 'chat',
          skillPath: null,
          modelId: 'claude-4.5-sonnet',
          effort: 'medium',
          inputTokens: 1000,
          outputTokens: 500,
          cacheReadTokens: 200,
          costUsd: '0.0125',
          costSource: 'computed',
          durationMs: 4000,
          createdAt: '2026-12-10T10:00:00.000Z',
        },
        {
          id: 'ev-2',
          runId: 'agent-2',
          threadId: 'thread-2',
          feature: 'cloud-agent',
          skillPath: null,
          modelId: 'claude-4.5-opus',
          effort: null,
          inputTokens: 2000,
          outputTokens: 800,
          cacheReadTokens: 0,
          costUsd: '0.0875',
          costSource: 'actual',
          durationMs: 9000,
          createdAt: '2026-12-10T10:01:00.000Z',
        },
      ],
      labelByRunId: new Map([['agent-1', 'draft'], ['agent-2', 'implement']]),
      labelByThreadId: new Map([['thread-1', 'draft']]),
      pendingSteps: [],
    });

    expect(rollup.inputTokens).toBe(3000);
    expect(rollup.outputTokens).toBe(1300);
    expect(rollup.cacheReadTokens).toBe(200);
    expect(rollup.totalTokens).toBe(4500);
    expect(rollup.costUsd).toBeCloseTo(0.1, 6);
    expect(rollup.costSource).toBe('actual');
    expect(rollup.durationMs).toBe(13000);
    expect(rollup.interactions).toBe(2);
    expect(rollup.runs.map((r) => r.label)).toEqual(['draft', 'implement']);
  });
});
