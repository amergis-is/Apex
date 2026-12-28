import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface McpToolResult {
  content?: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

/** The only surface the org directory needs. Tests replace it with a fake. */
export interface McpToolCaller {
  callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult>;
  close(): Promise<void>;
}

export interface McpStdioClientOptions {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  /** First tool call can open a Microsoft sign-in window, so the default is long. */
  requestTimeoutMs?: number;
  clientVersion?: string;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_TIMEOUT_MS = 120_000;

/**
 * Minimal MCP client over stdio (newline-delimited JSON-RPC).
 * It starts the server on first use and supports only initialize and tools/call.
 */
export class McpStdioClient implements McpToolCaller {
  private child: ChildProcessWithoutNullStreams | null = null;
  private connecting: Promise<void> | null = null;
  private nextId = 1;
  private buffer = '';
  private readonly pending = new Map<number, PendingRequest>();

  constructor(private readonly options: McpStdioClientOptions) {}

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    await this.ensureConnected();
    return (await this.request('tools/call', { name, arguments: args })) as McpToolResult;
  }

  async close(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.connecting = null;
    this.rejectAll(new Error('MCP client closed'));
    if (child && !child.killed) child.kill();
  }

  private ensureConnected(): Promise<void> {
    if (!this.connecting) {
      this.connecting = this.connect().catch((error) => {
        this.connecting = null;
        throw error;
      });
    }
    return this.connecting;
  }

  private async connect(): Promise<void> {
    const child = spawn(this.options.command, this.options.args, {
      env: { ...process.env, ...this.options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      // npx is npx.cmd on Windows and needs a shell. Args are validated by the caller.
      shell: process.platform === 'win32',
      windowsHide: true,
    });
    this.child = child;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.onStdout(chunk));
    child.stderr.on('data', () => {});
    child.on('error', (error) => this.rejectAll(error));
    child.on('exit', (code) => {
      if (this.child === child) {
        this.child = null;
        this.connecting = null;
      }
      this.rejectAll(new Error(`MCP server exited with code ${code ?? 'unknown'}`));
    });

    await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'apex-desktop', version: this.options.clientVersion ?? '0.0.0' },
    });
    this.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  }

  private request(method: string, params: unknown): Promise<unknown> {
    const child = this.child;
    if (!child) return Promise.reject(new Error('MCP server is not running'));
    const id = this.nextId++;
    const timeoutMs = this.options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  private send(message: Record<string, unknown>): void {
    this.child?.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line) this.onLine(line);
      newline = this.buffer.indexOf('\n');
    }
  }

  private onLine(line: string): void {
    let message: { id?: number; result?: unknown; error?: { message?: string } };
    try {
      message = JSON.parse(line);
    } catch {
      return; // Ignore non-JSON output from the server.
    }
    if (typeof message.id !== 'number') return;
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.error) {
      entry.reject(new Error(message.error.message ?? 'MCP request failed'));
    } else {
      entry.resolve(message.result);
    }
  }

  private rejectAll(error: Error): void {
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(error);
      this.pending.delete(id);
    }
  }
}
