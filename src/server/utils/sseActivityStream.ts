import type { Request, Response } from 'express';
import type { CloudAgentActivityEvent } from '../../shared/types/devWorkbench';
import { startSseHeartbeat, writeSseEvent } from './sseResponse';

/** Sends a cloud agent's activity to one browser until the stream or the connection ends. */
export async function sendCloudAgentActivity(
  req: Request,
  res: Response,
  open: () => Promise<AsyncIterable<CloudAgentActivityEvent>>,
): Promise<void> {
  let iterator: AsyncIterator<CloudAgentActivityEvent> | null = null;
  let stopHeartbeat: (() => void) | null = null;
  let closed = false;

  req.on('close', () => {
    closed = true;
    stopHeartbeat?.();
    void iterator?.return?.();
  });

  try {
    iterator = (await open())[Symbol.asyncIterator]();

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    stopHeartbeat = startSseHeartbeat(res);

    while (!closed) {
      const next = await iterator.next();
      if (next.done) break;
      if (!writeSseEvent(res, { type: 'activity', event: next.value })) break;
    }
    if (!closed) {
      writeSseEvent(res, { type: 'stream_end' });
      res.end();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Cloud Agent activity stream failed';
    if (res.headersSent) {
      writeSseEvent(res, { type: 'stream_error', error: message });
      res.end();
    } else {
      const status = (err as Error & { status?: number }).status ?? 500;
      res.status(status).json({
        error: status === 500 ? 'Failed to stream Cloud Agent activity' : message,
      });
    }
  } finally {
    stopHeartbeat?.();
  }
}
