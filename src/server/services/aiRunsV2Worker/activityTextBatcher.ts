/**
 * Groups streamed reply and thinking text before it leaves the worker.
 *
 * Each activity checkpoint is one Service Bus message, sent in order. One message per token made a
 * report arrive more slowly than the model wrote it. Text now waits up to `intervalMs` and leaves as
 * one message. Any other event first sends the waiting text, so the log keeps its order.
 */
import type { AgentRunEventEnvelope } from '../../../shared/types/chat';
import { STREAM_PROGRESS_INTERVAL_MS } from './streamProgressBatcher';

/** Well below the size at which the checkpoint publisher cuts an event's text. */
const MAX_BATCH_BYTES = 6_000;

export type ActivityTextBatcher = Readonly<{
  publish(envelope: AgentRunEventEnvelope): Promise<void>;
  /** Sends any waiting text. Later checkpoints are dropped once the run ends, so call it first. */
  flush(): Promise<void>;
}>;

type TextEvent = Extract<AgentRunEventEnvelope['event'], { type: 'token' | 'thinking' }>;

/** A `thinking` event with no `seq` is a label, not a piece of the text, so it is not joined. */
function textEventOf(envelope: AgentRunEventEnvelope): TextEvent | null {
  const { event } = envelope;
  if (event.type === 'token') return event;
  return event.type === 'thinking' && event.seq !== undefined ? event : null;
}

export function createActivityTextBatcher(options: Readonly<{
  send(envelope: AgentRunEventEnvelope): Promise<void>;
  intervalMs?: number;
}>): ActivityTextBatcher {
  const intervalMs = options.intervalMs ?? STREAM_PROGRESS_INTERVAL_MS;
  let pending: { envelope: AgentRunEventEnvelope; type: TextEvent['type']; text: string } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let sending: Promise<void> = Promise.resolve();
  let failure: { error: unknown } | null = null;

  const sendPending = (): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    sending = sending.then(async () => {
      if (failure || !pending) return;
      const { envelope, text } = pending;
      pending = null;
      try {
        await options.send({ ...envelope, event: { ...envelope.event, text } as TextEvent });
      } catch (error) {
        failure = { error };
      }
    });
    return sending;
  };

  const flush = async (): Promise<void> => {
    await sendPending();
    if (failure) throw failure.error;
  };

  return {
    flush,
    async publish(envelope) {
      if (failure) throw failure.error;
      const event = textEventOf(envelope);
      if (!event) {
        await flush();
        await options.send(envelope);
        return;
      }
      if (pending && (
        pending.type !== event.type
        || Buffer.byteLength(pending.text, 'utf8') + Buffer.byteLength(event.text, 'utf8') > MAX_BATCH_BYTES
      )) {
        await flush();
      }
      // The newest envelope carries the newest `seq`, which clients use to drop repeats.
      pending = pending
        ? {
          envelope: { ...envelope, timestamp: pending.envelope.timestamp },
          type: event.type,
          text: pending.text + event.text,
        }
        : { envelope, type: event.type, text: event.text };
      timer ??= setTimeout(() => { void sendPending(); }, intervalMs);
    },
  };
}
