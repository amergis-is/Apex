jest.mock('../db', () => ({ __esModule: true, default: { end: jest.fn(), on: jest.fn() } }));

import type { PlaybookGraph } from '../../shared/types/playbook';
import {
  deriveCapabilityChips,
  normalizeModuleTags,
  summarizeRunMetrics,
} from '../services/playbookShowcaseService';

describe('playbookShowcaseService helpers', () => {
  it('filters and deduplicates valid module tags', () => {
    expect(normalizeModuleTags(['PRD', 'releases', 'unknown', 'prd'])).toEqual(['prd', 'releases']);
    expect(normalizeModuleTags(null)).toEqual([]);
  });

  it('derives capability chips from the template graph', () => {
    const graph: PlaybookGraph = {
      nodes: [
        { id: 'n1', stepType: 'cursor-agent', config: {} },
        { id: 'n2', stepType: 'approval-gate', config: {} },
        { id: 'n3', stepType: 'apex-action', config: { operation: 'create-ado-items' } },
        { id: 'n4', stepType: 'notify', config: {} },
      ],
      edges: [],
    };
    expect(deriveCapabilityChips(graph)).toEqual(['AI Agent', 'ADO', '1 Approval Gate', 'Notify']);
  });

  it('computes 30-day aggregated metrics without exposing private fields', () => {
    const result = summarizeRunMetrics([
      {
        project: 'Apex',
        status: 'completed',
        startedAt: '2026-12-01T00:00:00.000Z',
        completedAt: '2026-12-01T00:01:00.000Z',
      },
      {
        project: 'MaxView',
        status: 'completed',
        startedAt: '2026-12-02T00:00:00.000Z',
        completedAt: '2026-12-02T00:03:00.000Z',
      },
      {
        project: 'MaxView',
        status: 'failed',
        startedAt: '2026-12-03T00:00:00.000Z',
        completedAt: '2026-12-03T00:02:00.000Z',
      },
    ]);

    expect(result).toEqual({
      projectsUsingCount: 2,
      runsLast30Days: 3,
      successRate30d: 67,
      medianDurationSeconds: 120,
    });
  });
});
