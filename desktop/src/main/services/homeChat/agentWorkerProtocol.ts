import type {
  DesktopAgentActivityItem,
  DesktopChatAttachment,
  DesktopChatMessage,
  DesktopCursorAuthStatus,
} from '../../../shared/homeChat';

/** Cursor access for one request. Absent means this computer's own key or sign-in. */
export interface ChatCredential {
  apiKey?: string;
  /** Why Apex gave no token. The request fails with this text. */
  error?: string;
}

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
      credential?: ChatCredential;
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
      credential?: ChatCredential;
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
      type: 'prewarm';
      workspaceDir: string;
      model: string;
      credential?: ChatCredential;
    }
  | {
      /** Team rules changed on disk. Agents read them again before their next turn. */
      type: 'reload-rules';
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
      type: 'open-external';
      url: string;
    }
  | {
      type: 'shutdown-ack';
      requestId: string;
    };
