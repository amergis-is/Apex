import type { CloudAgentActivityEvent } from '../../../shared/types/devWorkbench';
import {
  toCloudRunActivityRows,
  toolGroupLabel,
  toolGroupStatus,
  type CloudRunToolCall,
} from '../cloudRunActivityRows';

function tool(callId: string, name: string, status: CloudAgentActivityEvent['status']): CloudAgentActivityEvent {
  return { id: `tool:${callId}:${status}`, kind: 'tool', title: name, status };
}

function thinking(id: string, detail: string): CloudAgentActivityEvent {
  return { id, kind: 'thinking', title: 'Thinking', detail };
}

function call(name: string, status: CloudRunToolCall['status']): CloudRunToolCall {
  return { key: name, name, status };
}

describe('toCloudRunActivityRows', () => {
  it('merges running and completed updates for one call and groups adjacent calls', () => {
    const rows = toCloudRunActivityRows([
      thinking('thinking:1', 'Looking for the route.'),
      tool('a', 'grep_search', 'running'),
      tool('b', 'grep_search', 'running'),
      tool('a', 'grep_search', 'completed'),
      tool('b', 'grep_search', 'completed'),
      thinking('thinking:2', 'Found it.'),
    ]);

    expect(rows.map((row) => row.type)).toEqual(['event', 'tools', 'event']);
    const group = rows[1];
    if (group.type !== 'tools') throw new Error('expected a tool group');
    expect(group.tools).toEqual([
      { key: 'tool:a', name: 'Searching the codebase', status: 'completed' },
      { key: 'tool:b', name: 'Searching the codebase', status: 'completed' },
    ]);
  });

  it('keeps a finished call finished when a late running update arrives', () => {
    const rows = toCloudRunActivityRows([
      tool('a', 'edit', 'failed'),
      tool('a', 'edit', 'running'),
    ]);

    expect(rows).toEqual([
      { type: 'tools', id: 'tool:a', tools: [{ key: 'tool:a', name: 'Editing files', status: 'failed' }] },
    ]);
  });

  it('returns no rows for no events and names an unnamed tool', () => {
    expect(toCloudRunActivityRows([])).toEqual([]);
    const rows = toCloudRunActivityRows([{ id: 'tool:x:running', kind: 'tool', title: '' }]);
    expect(rows).toEqual([
      { type: 'tools', id: 'tool:x', tools: [{ key: 'tool:x', name: 'Using a tool', status: 'running' }] },
    ]);
  });
});

describe('toolGroupStatus', () => {
  it('reports completed when every call completed', () => {
    expect(toolGroupStatus([call('read', 'completed'), call('edit', 'completed')])).toBe('completed');
  });

  it('reports a failure ahead of a running call', () => {
    expect(toolGroupStatus([call('read', 'running'), call('edit', 'failed')])).toBe('failed');
    expect(toolGroupStatus([call('read', 'running'), call('edit', 'completed')])).toBe('running');
  });
});

describe('toolGroupLabel', () => {
  it('counts repeated tools', () => {
    expect(toolGroupLabel([
      call('Searching the codebase', 'completed'),
      call('Searching the codebase', 'completed'),
      call('Reading files', 'completed'),
    ])).toBe('Searching the codebase ×2 · Reading files');
  });

  it('returns an empty label for no calls', () => {
    expect(toolGroupLabel([])).toBe('');
  });
});
