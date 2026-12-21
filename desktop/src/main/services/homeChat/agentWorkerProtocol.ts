import type {
  DesktopAgentActivityItem,
  DesktopChatAttachment,
  DesktopChatMessage,
  DesktopCursorAuthStatus,
  DesktopModelOption,
} from '../../../shared/homeChat';

export type WorkerInboundMessage =
  | {
      type: 'run-turn';
      requestId: string;
      threadId: string;
      runId: string;
      prompt: string;
      model: string;
      workspaceDir: string;
      resumeAgentId: string | null;
      attachments?: DesktopChatAttachment[];
    }
  | {
      type: 'steer-turn';
      requestId: string;
      threadId: string;
      text: string;
    }
  | {
      type: 'summarize-thread';
      requestId: string;
      threadId: string;
      runId: string;
      model: string;
      workspaceDir: string;
      resumeAgentId: string | null;
    }
  | {
      type: 'cancel-turn';
      requestId: string;
      threadId: string;
    }
  | {
      type: 'check-auth';
      requestId: string;
    }
  | {
      type: 'sign-in';
      requestId: string;
    }
  | {
      type: 'list-models';
      requestId: string;
    }
  | {
      type: 'prewarm';
      workspaceDir: string;
      model: string;
    }
  | {
      type: 'shutdown';
      requestId: string;
    };

export type WorkerOutboundMessage =
  | {
      type: 'ready';
    }
  | {
      type: 'stream-event';
      threadId: string;
      runId: string;
      eventId: string;
      event: Record<string, unknown>;
    }
  | {
      type: 'turn-completed';
      requestId: string;
      threadId: string;
      runId: string;
      cursorAgentId: string | null;
      assistantMessage: DesktopChatMessage | null;
      activity: DesktopAgentActivityItem[];
    }
  | {
      type: 'turn-cancelled';
      requestId: string;
      threadId: string;
      runId: string;
      cursorAgentId: string | null;
    }
  | {
      type: 'turn-failed';
      requestId: string;
      threadId: string;
      runId: string;
      cursorAgentId: string | null;
      errorMessage: string;
    }
  | {
      type: 'summary-completed';
      requestId: string;
      threadId: string;
      runId: string;
      cursorAgentId: string | null;
      fallback: boolean;
    }
  | {
      type: 'steer-result';
      requestId: string;
      applied: boolean;
      reason?: string;
    }
  | {
      type: 'cancel-result';
      requestId: string;
      cancelled: boolean;
    }
  | {
      type: 'auth-status';
      requestId: string;
      status: DesktopCursorAuthStatus;
      loginUrl?: string;
    }
  | {
      type: 'models-list';
      requestId: string;
      models: DesktopModelOption[];
      errorMessage?: string;
    }
  | {
      type: 'open-external';
      url: string;
    }
  | {
      type: 'shutdown-ack';
      requestId: string;
    };
