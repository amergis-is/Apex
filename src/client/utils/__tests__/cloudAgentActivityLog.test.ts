import type { CloudAgentActivityEvent } from '../../../shared/types/devWorkbench';
import {
  appendCloudActivityEvent,
  cloudAgentActivityLabel,
  cloudAgentPhaseIndex,
} from '../cloudAgentActivityLog';

function event(
  partial: Pick<CloudAgentActivityEvent, 'id' | 'kind'> & Partial<CloudAgentActivityEvent>,
): CloudAgentActivityEvent {
  return { title: partial.kind, ...partial };
}

describe('cloud agent activity log', () => {
  it('joins streamed reply chunks into one row and adds no space inside a word', () => {
    const first = appendCloudActivityEvent([], event({
      id: 'a1',
      kind: 'assistant',
      title: 'Assistant',
      detail: 'Implement',
    }));
    const second = appendCloudActivityEvent(first, event({
      id: 'a2',
      kind: 'assistant',
      title: 'Assistant',
      detail: 'ing it',
    }));
    const third = appendCloudActivityEvent(second, event({
      id: 'a3',
      kind: 'assistant',
      title: 'Assistant',
      detail: '.',
    }));

    expect(third).toHaveLength(1);
    expect(third[0].detail).toBe('Implementing it.');
  });

  it('keeps a leading space that arrived with the chunk', () => {
    const merged = appendCloudActivityEvent(
      [event({ id: 'a1', kind: 'assistant', title: 'Assistant', detail: 'if' })],
      event({ id: 'a2', kind: 'assistant', title: 'Assistant', detail: ' needed' }),
    );
    expect(merged[0].detail).toBe('if needed');
  });

  it('starts a new row when a tool call interrupts the reply', () => {
    const merged = appendCloudActivityEvent(
      [event({ id: 'a1', kind: 'assistant', title: 'Assistant', detail: 'Looking.' })],
      event({ id: 't1', kind: 'tool', title: 'Shell', detail: 'Running', status: 'running' }),
    );
    expect(merged).toHaveLength(2);
    expect(merged[1].title).toBe('Shell');
  });

  it('shows one row for a tool call, with its target and its last status', () => {
    const started = appendCloudActivityEvent([], event({
      id: 'tool:c1:running', kind: 'tool', title: 'shell', status: 'running', target: 'npm test',
    }));
    const ended = appendCloudActivityEvent(started, event({
      id: 'tool:c1:completed', kind: 'tool', title: 'shell', status: 'completed',
    }));
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ id: 'tool:c1:running', status: 'completed', target: 'npm test' });
    expect(cloudAgentActivityLabel(started)).toBe('Running a command: npm test');
  });

  it('says which tool is running', () => {
    expect(cloudAgentActivityLabel([
      event({ id: 't1', kind: 'tool', title: 'Shell', status: 'running' }),
    ])).toBe('Running a command');
  });

  it('says the reply is done and the pull request is still outstanding', () => {
    expect(cloudAgentActivityLabel([
      event({ id: 'a1', kind: 'assistant', title: 'Assistant', detail: 'Done.' }),
      event({ id: 's1', kind: 'status', title: 'FINISHED', status: 'completed' }),
    ])).toBe('Reply finished. Waiting for the branch and pull request.');
  });

  it('follows a tool that starts after the reply was marked finished', () => {
    expect(cloudAgentActivityLabel([
      event({ id: 's1', kind: 'status', title: 'FINISHED', status: 'completed' }),
      event({ id: 't1', kind: 'tool', title: 'edit', status: 'running' }),
    ])).toBe('Editing files');
  });

  it('stays on Queued until the first event, then Working while the step is live', () => {
    expect(cloudAgentPhaseIndex(0, true)).toBe(0);
    expect(cloudAgentPhaseIndex(4, true)).toBe(1);
    expect(cloudAgentPhaseIndex(4, false)).toBe(2);
  });
});
