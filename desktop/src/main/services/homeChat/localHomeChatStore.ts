import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  DesktopChatMessage,
  DesktopChatThread,
  DesktopChatThreadKickoff,
  DesktopChatThreadStatus,
  DesktopChatThreadSummary,
  DesktopHarnessSummaryMarker,
  DesktopListThreadsQuery,
} from '../../../shared/homeChat';

export interface StoredHomeChatThread extends DesktopChatThread {
  latestSummary?: DesktopHarnessSummaryMarker | null;
}

interface StoreFileShape {
  version: 1;
  workspaceDir?: string;
  threads: Record<string, StoredHomeChatThread>;
}

const DEFAULT_USER_ID = 'desktop-local-user';
const PREVIEW_MAX_CHARS = 120;

function isFolder(target: string): Promise<boolean> {
  return fs.stat(target).then(
    (stat) => stat.isDirectory(),
    () => false,
  );
}

function deriveThreadTitle(thread: StoredHomeChatThread): string {
  if (thread.kickoff.pillLabel?.trim()) {
    return thread.kickoff.pillLabel.trim();
  }
  const firstUser = thread.messages.find(
    (m) => m.role === 'user' && !m.hidden && m.text.trim().length > 0,
  );
  if (firstUser) {
    const collapsed = firstUser.text.replace(/\s+/g, ' ').trim();
    return collapsed.length > 60 ? `${collapsed.slice(0, 57)}…` : collapsed;
  }
  return 'New chat';
}

function deriveMessagePreview(thread: StoredHomeChatThread): string | undefined {
  const firstUser = thread.messages.find(
    (m) => m.role === 'user' && !m.hidden && m.text.trim().length > 0,
  );
  if (!firstUser) return undefined;
  const collapsed = firstUser.text.replace(/\s+/g, ' ').trim();
  return collapsed.length > PREVIEW_MAX_CHARS
    ? `${collapsed.slice(0, PREVIEW_MAX_CHARS - 1)}…`
    : collapsed;
}

function buildSnippet(text: string, needleLower: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  const idx = collapsed.toLowerCase().indexOf(needleLower);
  if (idx < 0) return collapsed.slice(0, PREVIEW_MAX_CHARS);
  const start = Math.max(0, idx - 40);
  const end = Math.min(collapsed.length, start + PREVIEW_MAX_CHARS);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < collapsed.length ? '…' : '';
  return `${prefix}${collapsed.slice(start, end)}${suffix}`;
}

export class LocalHomeChatStore {
  private loaded = false;
  private state: StoreFileShape = { version: 1, threads: {} };
  private writeChain: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath: string,
    private readonly defaultScratchDir: string,
  ) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(this.defaultScratchDir, { recursive: true });
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreFileShape>;
      const threads =
        parsed && typeof parsed === 'object' && parsed.threads && typeof parsed.threads === 'object'
          ? (parsed.threads as Record<string, StoredHomeChatThread>)
          : {};
      // Recover any stale 'running' status left behind if the app closed mid-turn.
      for (const thread of Object.values(threads)) {
        if (thread.status === 'running') {
          thread.status = 'idle';
          thread.activeRunId = undefined;
        }
      }
      this.state = {
        version: 1,
        workspaceDir:
          typeof parsed.workspaceDir === 'string' && parsed.workspaceDir.trim()
            ? parsed.workspaceDir
            : undefined,
        threads,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        // Corrupted file: start clean in memory rather than crashing Desktop startup.
        this.state = { version: 1, threads: {} };
      }
    }
    this.loaded = true;
  }

  private persist(): Promise<void> {
    const snapshot = JSON.stringify(this.state, null, 2);
    this.writeChain = this.writeChain
      .catch(() => {})
      .then(async () => {
        await fs.mkdir(path.dirname(this.filePath), { recursive: true });
        const tempPath = `${this.filePath}.tmp`;
        await fs.writeFile(tempPath, snapshot, 'utf8');
        await fs.rename(tempPath, this.filePath);
      });
    return this.writeChain;
  }

  async getWorkspaceState(): Promise<{ workspaceDir: string; isDefaultScratch: boolean }> {
    await this.ensureLoaded();
    const saved = this.state.workspaceDir;
    // A deleted folder is not a workspace. The agent would create it again, empty.
    if (saved && (await isFolder(saved))) {
      return { workspaceDir: saved, isDefaultScratch: false };
    }
    return { workspaceDir: this.defaultScratchDir, isDefaultScratch: true };
  }

  async setWorkspaceDir(workspaceDir: string | null): Promise<{
    workspaceDir: string;
    isDefaultScratch: boolean;
  }> {
    await this.ensureLoaded();
    const trimmed = workspaceDir?.trim();
    this.state.workspaceDir = trimmed && trimmed.length > 0 ? trimmed : undefined;
    await this.persist();
    return this.getWorkspaceState();
  }

  async createThread(input: {
    kickoff: DesktopChatThreadKickoff;
    workspaceDir?: string;
    userId?: string;
  }): Promise<StoredHomeChatThread> {
    await this.ensureLoaded();
    const now = new Date().toISOString();
    const ws = input.workspaceDir?.trim() || (await this.getWorkspaceState()).workspaceDir;
    const id = randomUUID();
    const thread: StoredHomeChatThread = {
      id,
      userId: input.userId ?? DEFAULT_USER_ID,
      kickoff: {
        project: input.kickoff.project || 'Desktop',
        repo: input.kickoff.repo || path.basename(ws) || 'local',
        branch: input.kickoff.branch ?? 'main',
        model: input.kickoff.model,
        skillPath: input.kickoff.skillPath,
        pillLabel: input.kickoff.pillLabel,
        pillDescription: input.kickoff.pillDescription,
      },
      messages: [],
      status: 'idle',
      workspaceDir: ws,
      flagged: false,
      harnessArea: 'agent-home',
      harnessVersion: 1,
      createdAt: now,
      lastActivityAt: now,
      latestSummary: null,
    };
    this.state.threads[id] = thread;
    await this.persist();
    return structuredClone(thread);
  }

  async getThread(threadId: string): Promise<StoredHomeChatThread | null> {
    await this.ensureLoaded();
    const found = this.state.threads[threadId];
    return found ? structuredClone(found) : null;
  }

  async listThreads(query: DesktopListThreadsQuery = {}): Promise<DesktopChatThreadSummary[]> {
    await this.ensureLoaded();
    const limit = Math.max(1, Math.min(query.limit ?? 50, 200));
    const projectFilter = query.project?.trim() || null;
    const needle = query.q?.trim() ? query.q.trim().toLowerCase() : null;
    const flaggedOnly = Boolean(query.flaggedOnly);

    const all = Object.values(this.state.threads)
      .filter((t) => !projectFilter || t.kickoff.project === projectFilter)
      .sort(
        (a, b) =>
          new Date(b.lastActivityAt).getTime() - new Date(a.lastActivityAt).getTime(),
      );

    const results: DesktopChatThreadSummary[] = [];
    for (const thread of all) {
      if (needle && flaggedOnly && !thread.flagged) continue;
      const title = deriveThreadTitle(thread);
      const summaryBase: DesktopChatThreadSummary = {
        id: thread.id,
        userId: thread.userId,
        title,
        status: thread.status,
        kickoff: {
          project: thread.kickoff.project,
          repo: thread.kickoff.repo,
          skillPath: thread.kickoff.skillPath,
          pillLabel: thread.kickoff.pillLabel,
          pillDescription: thread.kickoff.pillDescription,
        },
        messagePreview: deriveMessagePreview(thread),
        flagged: thread.flagged,
        flaggedAt: thread.flaggedAt,
        harnessArea: thread.harnessArea ?? 'agent-home',
        harnessVersion: thread.harnessVersion ?? 1,
        createdAt: thread.createdAt,
        lastActivityAt: thread.lastActivityAt,
      };

      if (!needle) {
        results.push(summaryBase);
      } else {
        const matchedMessage = thread.messages.find(
          (m) =>
            !m.hidden &&
            (m.role === 'user' || m.role === 'agent') &&
            m.text.toLowerCase().includes(needle),
        );
        if (matchedMessage && (matchedMessage.role === 'user' || matchedMessage.role === 'agent')) {
          results.push({
            ...summaryBase,
            match: {
              messageId: matchedMessage.id,
              role: matchedMessage.role,
              snippet: buildSnippet(matchedMessage.text, needle),
              matchedAt: matchedMessage.ts,
            },
          });
        } else if (title.toLowerCase().includes(needle)) {
          results.push({
            ...summaryBase,
            titleOnly: true,
          });
        }
      }

      if (results.length >= limit) break;
    }
    return results;
  }

  async appendMessage(threadId: string, message: DesktopChatMessage): Promise<StoredHomeChatThread> {
    await this.ensureLoaded();
    const thread = this.state.threads[threadId];
    if (!thread) throw new Error(`Thread "${threadId}" not found`);
    thread.messages.push(structuredClone(message));
    thread.lastActivityAt = message.ts || new Date().toISOString();
    await this.persist();
    return structuredClone(thread);
  }

  async updateThread(
    threadId: string,
    patch: {
      status?: DesktopChatThreadStatus;
      activeRunId?: string | null;
      cursorAgentId?: string | null;
      lastError?: string | null;
      model?: string;
      latestSummary?: DesktopHarnessSummaryMarker | null;
    },
  ): Promise<StoredHomeChatThread> {
    await this.ensureLoaded();
    const thread = this.state.threads[threadId];
    if (!thread) throw new Error(`Thread "${threadId}" not found`);
    if (patch.status !== undefined) thread.status = patch.status;
    if (patch.activeRunId !== undefined) {
      thread.activeRunId = patch.activeRunId ?? undefined;
    }
    if (patch.cursorAgentId !== undefined) {
      thread.cursorAgentId = patch.cursorAgentId ?? undefined;
    }
    if (patch.lastError !== undefined) {
      thread.lastError = patch.lastError ?? undefined;
    }
    if (patch.model !== undefined) {
      thread.kickoff.model = patch.model;
    }
    if (patch.latestSummary !== undefined) {
      thread.latestSummary = patch.latestSummary;
    }
    thread.lastActivityAt = new Date().toISOString();
    await this.persist();
    return structuredClone(thread);
  }

  async flagThread(
    threadId: string,
    flagged: boolean,
  ): Promise<{ flagged: boolean; flaggedAt: string | null }> {
    await this.ensureLoaded();
    const thread = this.state.threads[threadId];
    if (!thread) throw new Error(`Thread "${threadId}" not found`);
    thread.flagged = flagged;
    thread.flaggedAt = flagged ? new Date().toISOString() : undefined;
    await this.persist();
    return { flagged: thread.flagged, flaggedAt: thread.flaggedAt ?? null };
  }

  async deleteThread(threadId: string): Promise<boolean> {
    await this.ensureLoaded();
    if (!this.state.threads[threadId]) return false;
    delete this.state.threads[threadId];
    await this.persist();
    return true;
  }
}
