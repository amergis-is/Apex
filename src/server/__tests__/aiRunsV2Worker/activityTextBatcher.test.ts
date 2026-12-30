import type { AgentRunEventEnvelope } from '../../../shared/types/chat';
import { createActivityTextBatcher } from '../../services/aiRunsV2Worker/activityTextBatcher';

function envelope(event: Record<string, unknown>, timestamp = 't1'): AgentRunEventEnvelope {
  return { runId: 'run-1', timestamp, event } as unknown as AgentRunEventEnvelope;
}
const token = (text: string, seq: number, timestamp?: string) => envelope({ type: 'token', text, seq }, timestamp);

describe('createActivityTextBatcher', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('sends the tokens of one interval as one event, with the newest seq and the first time', async () => {
    const sent: AgentRunEventEnvelope[] = [];
    const batcher = createActivityTextBatcher({ send: async (item) => { sent.push(item); }, intervalMs: 250 });
    await batcher.publish(token('Implement', 1, 't1'));
    await batcher.publish(token('ing', 2, 't2'));
    expect(sent).toEqual([]);
    await jest.advanceTimersByTimeAsync(250);
    expect(sent).toEqual([token('Implementing', 2, 't1')]);
  });

  it('sends waiting text before any other event, so the order holds', async () => {
    const sent: string[] = [];
    const batcher = createActivityTextBatcher({ send: async ({ event }) => { sent.push(event.type); } });
    await batcher.publish(token('a', 1));
    await batcher.publish(envelope({ type: 'thinking', text: 'b', seq: 2 }));
    await batcher.publish(envelope({ type: 'tool_status', callId: 'c1' }));
    expect(sent).toEqual(['token', 'thinking', 'tool_status']);
  });

  it('flush sends the rest, and reports a send that failed', async () => {
    const send = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('bus down'));
    const batcher = createActivityTextBatcher({ send });
    await batcher.publish(token('a', 1));
    await batcher.flush();
    expect(send).toHaveBeenCalledTimes(1);
    await batcher.publish(token('b', 2));
    await expect(batcher.flush()).rejects.toThrow('bus down');
  });
});
