jest.mock('../db', () => ({ __esModule: true, default: { end: jest.fn(), on: jest.fn() } }));

import type { PlaybookGraph } from '../../shared/types/playbook';
import {
  PlaybookGuardViolationError,
  assertLoopRegionsValid,
} from '../services/playbookGuardService';

describe('assertLoopRegionsValid (SESE loop blocks, Part 4 Item #3)', () => {
  it('accepts a valid single-entry single-exit multi-step loop block', () => {
    const graph: PlaybookGraph = {
      nodes: [
        { id: 'loop-1', stepType: 'foreach', config: { items: ['a', 'b'], maxIterations: 5 } },
        { id: 'draft', stepType: 'cursor-agent', title: 'Draft', config: {} },
        { id: 'review', stepType: 'approval-gate', title: 'Review', config: {} },
        { id: 'end-1', stepType: 'loop-end', config: { loopStartId: 'loop-1' } },
        { id: 'done', stepType: 'notify', title: 'Done', config: {} },
      ],
      edges: [
        { from: 'loop-1', to: 'draft' },
        { from: 'draft', to: 'review' },
        { from: 'review', to: 'end-1' },
        { from: 'end-1', to: 'done' },
      ],
    };

    expect(() => assertLoopRegionsValid(graph)).not.toThrow();
  });

  it('rejects a loop-end without a matching foreach or until start', () => {
    const graph: PlaybookGraph = {
      nodes: [
        { id: 'n1', stepType: 'notify', title: 'Notify', config: {} },
        { id: 'end-1', stepType: 'loop-end', config: { loopStartId: 'missing' } },
      ],
      edges: [{ from: 'n1', to: 'end-1' }],
    };

    expect(() => assertLoopRegionsValid(graph)).toThrow(PlaybookGuardViolationError);
  });

  it('rejects a side-entry edge from outside the loop into an interior step', () => {
    const graph: PlaybookGraph = {
      nodes: [
        { id: 'outside', stepType: 'notify', title: 'Outside', config: {} },
        { id: 'loop-1', stepType: 'foreach', config: { items: ['a'], maxIterations: 3 } },
        { id: 'body', stepType: 'notify', title: 'Body', config: {} },
        { id: 'end-1', stepType: 'loop-end', config: { loopStartId: 'loop-1' } },
      ],
      edges: [
        { from: 'loop-1', to: 'body' },
        { from: 'outside', to: 'body' },
        { from: 'body', to: 'end-1' },
      ],
    };

    expect(() => assertLoopRegionsValid(graph)).toThrow(/cannot be entered from outside/i);
  });

  it('rejects a side-exit path that leaves the loop without passing through loop-end', () => {
    const graph: PlaybookGraph = {
      nodes: [
        { id: 'loop-1', stepType: 'until', config: { done: true, iteration: 0, maxIterations: 3 } },
        { id: 'body', stepType: 'branch', config: {} },
        { id: 'escape', stepType: 'notify', title: 'Escape', config: {} },
        { id: 'end-1', stepType: 'loop-end', config: { loopStartId: 'loop-1' } },
      ],
      edges: [
        { from: 'loop-1', to: 'body' },
        { from: 'body', to: 'end-1' },
        { from: 'body', to: 'escape' },
      ],
    };

    expect(() => assertLoopRegionsValid(graph)).toThrow(/exits without passing through/i);
  });

  it('rejects nested loops in v1', () => {
    const graph: PlaybookGraph = {
      nodes: [
        { id: 'outer', stepType: 'foreach', config: { items: ['a'], maxIterations: 3 } },
        { id: 'inner', stepType: 'until', config: { done: true, iteration: 0, maxIterations: 2 } },
        { id: 'outer-end', stepType: 'loop-end', config: { loopStartId: 'outer' } },
      ],
      edges: [
        { from: 'outer', to: 'inner' },
        { from: 'inner', to: 'outer-end' },
      ],
    };

    expect(() => assertLoopRegionsValid(graph)).toThrow(/Nested loops are not supported/i);
  });
});
