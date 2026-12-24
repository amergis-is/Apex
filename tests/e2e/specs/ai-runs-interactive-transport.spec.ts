import type { WebSocketRoute } from '@playwright/test';
import {
  E2E_PROJECT,
  expect,
  PERSONA_OIDS,
  test,
} from '../support/fixtures';
import {
  stubAdoProjects,
  suppressBetaAnnouncement,
  suppressSseStreams,
} from '../support/api-stubs';
import type {
  HarnessCommandBody,
  HarnessReceipt,
  HarnessThreadSnapshot,
  HarnessThreadState,
} from '../../../src/shared/types/chatHarness';

/**
 * Task 7 — Durable interactive transport cutover contract (Chat Harness).
 *
 * Proves the client/server boundary for `ai-runs-v2-transport` on the
 * governed InterviewChatView harness runtime with mocked snapshot, command,
 * and WebSocket boundaries. Does not require or change Azure.
 *
 * 1. Closed WebSocket → one HTTP command
 * 2. Accepted send → friendly queued then dispatched status
 * 3. WebSocket closed → HTTP command fallback sends once and reconnect stream delivers reply
 * 4. Failed-run retry keeps one user bubble
 * 5. Unsupported stdio MCP → 422, no queued status
 * 6. Global saturation stays queued
 * 7. Third per-user turn → 429 USER_INTERACTIVE_LIMIT
 */

const TURN_ID = '20000000-0000-4000-8000-000000000001';
const RUN_ID = '50000000-0000-4000-8000-000000000001';
const RUN_ID_2 = '50000000-0000-4000-8000-000000000002';

function makeThreadState(
  overrides: Partial<HarnessThreadState> = {},
): HarnessThreadState {
  return {
    threadStatus: 'idle',
    activeRunId: null,
    phase: 'idle',
    harnessArea: 'interview',
    pendingCommands: [],
    latestSummary: null,
    canWrite: true,
    ...overrides,
  };
}

function makeReceipt(
  command: Pick<HarnessCommandBody, 'commandId' | 'kind'>,
  runId: string,
): HarnessReceipt {
  return {
    commandId: command.commandId,
    kind: command.kind,
    status: 'accepted',
    runId,
    updatedAt: '2026-08-07T00:00:01.000Z',
  };
}

async function stubInterviewSurface(
  page: Parameters<typeof stubAdoProjects>[0],
  interviewId: string,
  threadId: string,
  messages: HarnessThreadSnapshot['messages'] = [],
  stateOverrides: Partial<HarnessThreadState> = {},
): Promise<void> {
  await suppressBetaAnnouncement(page);

  await page.route(`**/api/interviews/${interviewId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: interviewId,
        chatThreadId: threadId,
        authorId: PERSONA_OIDS.ba,
        title: 'Interactive transport',
        project: E2E_PROJECT,
        repo: 'AI-Pilot',
        status: 'in_progress',
        prdCount: 0,
        prds: [],
        createdAt: '2026-08-07T00:00:00.000Z',
        updatedAt: '2026-08-07T00:00:00.000Z',
      }),
    });
  });

  await page.route(`**/api/chat/threads/${threadId}`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: threadId,
        userId: PERSONA_OIDS.ba,
        kickoff: {
          project: E2E_PROJECT,
          repo: 'AI-Pilot',
          branch: 'main',
          model: 'auto',
        },
        messages,
        status: stateOverrides.threadStatus ?? 'idle',
        activeRunId: stateOverrides.activeRunId ?? null,
        workspaceDir: `/tmp/${threadId}`,
        flagged: false,
        createdAt: '2026-08-07T00:00:00.000Z',
        lastActivityAt: '2026-08-07T00:00:00.000Z',
      }),
    });
  });

  await page.route(
    `**/api/harness/threads/${threadId}/snapshot`,
    async (route) => {
      const snapshot: HarnessThreadSnapshot = {
        messages,
        state: makeThreadState(stateOverrides),
        latestSummary: null,
        canWrite: true,
      };
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot),
      });
    },
  );
}

test.describe('durable interactive transport cutover @ai-runs-v2-transport', () => {
  test('closed WebSocket sends one command over HTTP', async ({
    page,
    loginAsPersona,
  }) => {
    const serverAvailable = await page.request
      .get('/health')
      .then((response) => response.ok())
      .catch(() => false);
    test.skip(!serverAvailable, 'Requires the local Apex E2E server');

    await stubAdoProjects(page);
    await suppressSseStreams(page);

    const interviewId = 'interview-legacy-flag-off';
    const threadId = 'thread-legacy-flag-off';
    await stubInterviewSurface(page, interviewId, threadId);

    // Close WS so the harness falls back to HTTP POST /commands.
    if (typeof page.routeWebSocket === 'function') {
      await page.routeWebSocket(
        `**/api/interactive/threads/${threadId}/stream*`,
        (ws) => {
          ws.close();
        },
      );
    }

    let commandPosts = 0;
    await page.route(
      `**/api/harness/threads/${threadId}/commands`,
      async (route) => {
        commandPosts += 1;
        const command = route.request().postDataJSON() as HarnessCommandBody;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            makeReceipt(command, command.kind === 'retry' ? RUN_ID_2 : RUN_ID),
          ),
        });
      },
    );

    await loginAsPersona('ba');
    await page.goto(`/backlog/interview/${interviewId}`);
    await page.getByTestId('interview-message-input').fill('Legacy path');
    await page.getByTestId('interview-message-input').press('Enter');

    await expect.poll(() => commandPosts).toBe(1);
  });

  test('accepted send shows friendly queued then dispatched status', async ({
    page,
    loginAsPersona,
  }) => {
    const serverAvailable = await page.request
      .get('/health')
      .then((response) => response.ok())
      .catch(() => false);
    test.skip(!serverAvailable, 'Requires the local Apex E2E server');
    test.skip(
      typeof page.routeWebSocket !== 'function',
      'Requires Playwright WebSocket routing support',
    );

    await stubAdoProjects(page);
    await suppressSseStreams(page);

    const interviewId = 'interview-durable-accept';
    const threadId = 'thread-durable-accept';
    await stubInterviewSurface(page, interviewId, threadId);

    let activeWs: WebSocketRoute | null = null;
    await page.routeWebSocket(
      `**/api/interactive/threads/${threadId}/stream*`,
      (ws) => {
        activeWs = ws;
        ws.send(JSON.stringify({ type: 'state', state: makeThreadState() }));
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { type?: string } & HarnessCommandBody;
          if (msg.type === 'command' && msg.kind === 'send') {
            ws.send(
              JSON.stringify({
                type: 'receipt',
                receipt: makeReceipt(msg, RUN_ID),
              }),
            );
            ws.send(
              JSON.stringify({
                type: 'state',
                state: makeThreadState({
                  threadStatus: 'running',
                  activeRunId: RUN_ID,
                  phase: 'starting',
                }),
              }),
            );
            ws.send(
              JSON.stringify({
                type: 'event',
                id: 'evt-queued',
                data: {
                  type: 'phase',
                  phase: 'queued',
                  status: 'pending',
                  runId: RUN_ID,
                  detail: 'Queued — waiting for available worker',
                },
              }),
            );
          }
        });
      },
    );

    await loginAsPersona('ba');
    await page.goto(`/backlog/interview/${interviewId}`);
    await page.getByTestId('interview-message-input').fill('Durable turn');
    await page.getByTestId('interview-message-input').press('Enter');

    await expect(page.getByTestId('agent-run-status-queued')).toHaveText(
      'Starting…',
      { timeout: 15_000 },
    );
    await expect(page.getByTestId('agent-run-status-queued')).not.toContainText(
      'waiting',
    );

    activeWs!.send(
      JSON.stringify({
        type: 'event',
        id: 'evt-dispatched',
        data: {
          type: 'phase',
          phase: 'dispatched',
          status: 'running',
          runId: RUN_ID,
          detail: 'Starting…',
        },
      }),
    );

    await expect(page.getByTestId('agent-run-status-dispatched')).toHaveText(
      'Starting…',
      { timeout: 15_000 },
    );
  });

  test('WebSocket failure switches to HTTP command fallback without sending another message', async ({
    page,
    loginAsPersona,
  }) => {
    const serverAvailable = await page.request
      .get('/health')
      .then((response) => response.ok())
      .catch(() => false);
    test.skip(!serverAvailable, 'Requires the local Apex E2E server');
    test.skip(
      typeof page.routeWebSocket !== 'function',
      'Requires Playwright WebSocket routing support',
    );

    await stubAdoProjects(page);
    await suppressSseStreams(page);

    const interviewId = 'interview-ws-sse-fallback';
    const threadId = 'thread-ws-sse-fallback';
    await stubInterviewSurface(page, interviewId, threadId);

    let commandPosts = 0;
    await page.routeWebSocket(
      `**/api/interactive/threads/${threadId}/stream*`,
      (ws) => {
        if (commandPosts === 0) {
          ws.close();
          return;
        }
        ws.send(
          JSON.stringify({
            type: 'state',
            state: makeThreadState({
              threadStatus: 'running',
              activeRunId: RUN_ID,
              phase: 'running',
            }),
          }),
        );
        ws.send(
          JSON.stringify({
            type: 'event',
            id: 'evt-recovered-msg',
            data: {
              type: 'message',
              message: {
                id: 'assistant-1',
                role: 'assistant',
                text: 'Recovered over reconnect',
                ts: '2026-08-07T00:00:02.000Z',
              },
            },
          }),
        );
        ws.send(
          JSON.stringify({
            type: 'event',
            id: 'evt-recovered-done',
            data: { type: 'done', runId: RUN_ID },
          }),
        );
      },
    );

    await page.route(
      `**/api/harness/threads/${threadId}/commands`,
      async (route) => {
        commandPosts += 1;
        const command = route.request().postDataJSON() as HarnessCommandBody;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            makeReceipt(command, command.kind === 'retry' ? RUN_ID_2 : RUN_ID),
          ),
        });
      },
    );

    await loginAsPersona('ba');
    await page.goto(`/backlog/interview/${interviewId}`);
    await page.getByTestId('interview-message-input').fill('Transport only');
    await page.getByTestId('interview-message-input').press('Enter');

    await expect.poll(() => commandPosts).toBe(1);
    await expect(page.getByText('Recovered over reconnect')).toHaveCount(1, {
      timeout: 20_000,
    });
    expect(commandPosts).toBe(1);
  });

  test('failed-run retry keeps one user bubble', async ({
    page,
    loginAsPersona,
  }) => {
    const serverAvailable = await page.request
      .get('/health')
      .then((response) => response.ok())
      .catch(() => false);
    test.skip(!serverAvailable, 'Requires the local Apex E2E server');
    test.skip(
      typeof page.routeWebSocket !== 'function',
      'Requires Playwright WebSocket routing support',
    );

    await stubAdoProjects(page);
    await suppressSseStreams(page);

    const interviewId = 'interview-retry-one-bubble';
    const threadId = 'thread-retry-one-bubble';
    const userMessage = {
      id: TURN_ID,
      role: 'user' as const,
      text: 'Original question',
      ts: '2026-08-07T00:00:00.000Z',
    };
    await stubInterviewSurface(page, interviewId, threadId, [userMessage], {
      threadStatus: 'running',
      activeRunId: RUN_ID,
      phase: 'running',
    });

    let retryCommands = 0;
    let sendCommands = 0;
    let activeWs: WebSocketRoute | null = null;
    await page.routeWebSocket(
      `**/api/interactive/threads/${threadId}/stream*`,
      (ws) => {
        ws.send(
          JSON.stringify({
            type: 'state',
            state: makeThreadState({
              threadStatus: 'running',
              activeRunId: RUN_ID,
              phase: 'running',
            }),
          }),
        );
        activeWs = ws;
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { type?: string } & HarnessCommandBody;
          if (msg.type === 'command' && msg.kind === 'retry') {
            retryCommands += 1;
            ws.send(
              JSON.stringify({
                type: 'receipt',
                receipt: makeReceipt(msg, RUN_ID_2),
              }),
            );
          }
          if (msg.type === 'command' && msg.kind === 'send') {
            sendCommands += 1;
          }
        });
      },
    );

    await page.route(
      `**/api/harness/threads/${threadId}/commands`,
      async (route) => {
        const body = route.request().postDataJSON() as { kind?: string };
        if (body.kind === 'retry') retryCommands += 1;
        if (body.kind === 'send') sendCommands += 1;
        const command = route.request().postDataJSON() as HarnessCommandBody;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            makeReceipt(command, command.kind === 'retry' ? RUN_ID_2 : RUN_ID),
          ),
        });
      },
    );

    await loginAsPersona('ba');
    const snapshotLoaded = page.waitForResponse(
      `**/api/harness/threads/${threadId}/snapshot`,
    );
    await page.goto(`/backlog/interview/${interviewId}`);
    await snapshotLoaded;
    // The composer is hidden until the viewer is known to be the author.
    await expect(page.getByTestId('interview-message-input')).toBeVisible();

    await expect(page.getByText('Original question')).toHaveCount(1, {
      timeout: 15_000,
    });
    await expect.poll(() => activeWs !== null).toBe(true);
    activeWs!.send(
      JSON.stringify({
        type: 'event',
        id: 'evt-fail-1',
        data: { type: 'error', error: 'Actor failed', runId: RUN_ID },
      }),
    );
    await expect(page.getByTestId('chat-run-terminal')).toHaveText('Error: Actor failed', {
      timeout: 15_000,
    });

    const retryButton = page.getByTestId('interview-retry-message');
    await expect(retryButton).toBeEnabled();
    await retryButton.click();
    await expect.poll(() => retryCommands).toBe(1);
    expect(sendCommands).toBe(0);
    await expect(page.getByText('Original question')).toHaveCount(1);
  });

  test('unsupported stdio MCP returns 422 and starts no App Service AI work', async ({
    page,
    loginAsPersona,
  }) => {
    const serverAvailable = await page.request
      .get('/health')
      .then((response) => response.ok())
      .catch(() => false);
    test.skip(!serverAvailable, 'Requires the local Apex E2E server');

    await stubAdoProjects(page);
    await suppressSseStreams(page);

    const interviewId = 'interview-stdio-mcp';
    const threadId = 'thread-stdio-mcp';
    await stubInterviewSurface(page, interviewId, threadId);

    if (typeof page.routeWebSocket === 'function') {
      await page.routeWebSocket(
        `**/api/interactive/threads/${threadId}/stream*`,
        (ws) => {
          ws.close();
        },
      );
    }

    let commandPosts = 0;
    await page.route(
      `**/api/harness/threads/${threadId}/commands`,
      async (route) => {
        commandPosts += 1;
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'INTERACTIVE_V2_STDIO_MCP_UNSUPPORTED',
          }),
        });
      },
    );

    await loginAsPersona('ba');
    await page.goto(`/backlog/interview/${interviewId}`);
    await page.getByTestId('interview-message-input').fill('stdio MCP pill');
    await page.getByTestId('interview-message-input').press('Enter');

    await expect.poll(() => commandPosts).toBe(1);
    await expect(
      page.getByTestId('interview-repo-not-ready'),
    ).toContainText(
      "This tool connection runs locally and isn't supported in chat. Choose a different tool.",
      { timeout: 10_000 },
    );
    await expect(page.getByTestId('agent-run-status-queued')).toHaveCount(0);
  });

  test('global saturation leaves the request queued', async ({
    page,
    loginAsPersona,
  }) => {
    const serverAvailable = await page.request
      .get('/health')
      .then((response) => response.ok())
      .catch(() => false);
    test.skip(!serverAvailable, 'Requires the local Apex E2E server');
    test.skip(
      typeof page.routeWebSocket !== 'function',
      'Requires Playwright WebSocket routing support',
    );

    await stubAdoProjects(page);
    await suppressSseStreams(page);

    const interviewId = 'interview-saturation-queued';
    const threadId = 'thread-saturation-queued';
    await stubInterviewSurface(page, interviewId, threadId);

    await page.routeWebSocket(
      `**/api/interactive/threads/${threadId}/stream*`,
      (ws) => {
        ws.send(JSON.stringify({ type: 'state', state: makeThreadState() }));
        ws.onMessage((raw) => {
          const msg = JSON.parse(String(raw)) as { type?: string } & HarnessCommandBody;
          if (msg.type === 'command' && msg.kind === 'send') {
            ws.send(
              JSON.stringify({
                type: 'receipt',
                receipt: makeReceipt(msg, RUN_ID),
              }),
            );
            ws.send(
              JSON.stringify({
                type: 'state',
                state: makeThreadState({
                  threadStatus: 'running',
                  activeRunId: RUN_ID,
                  phase: 'starting',
                }),
              }),
            );
            ws.send(
              JSON.stringify({
                type: 'event',
                id: 'evt-sat-queued',
                data: {
                  type: 'phase',
                  phase: 'queued',
                  status: 'pending',
                  runId: RUN_ID,
                  detail: 'Queued — waiting for available worker',
                },
              }),
            );
          }
        });
      },
    );

    await loginAsPersona('ba');
    await page.goto(`/backlog/interview/${interviewId}`);
    await page.getByTestId('interview-message-input').fill('Saturated');
    await page.getByTestId('interview-message-input').press('Enter');

    await expect(page.getByTestId('agent-run-status-queued')).toHaveText(
      'Starting…',
      { timeout: 15_000 },
    );
    await expect(page.getByText(/429|USER_INTERACTIVE_LIMIT/i)).toHaveCount(0);
  });

  test('a third per-user turn returns 429 USER_INTERACTIVE_LIMIT', async ({
    page,
    loginAsPersona,
  }) => {
    const serverAvailable = await page.request
      .get('/health')
      .then((response) => response.ok())
      .catch(() => false);
    test.skip(!serverAvailable, 'Requires the local Apex E2E server');

    await stubAdoProjects(page);
    await suppressSseStreams(page);

    const interviewId = 'interview-user-cap';
    const threadId = 'thread-user-cap';
    await stubInterviewSurface(page, interviewId, threadId);

    if (typeof page.routeWebSocket === 'function') {
      await page.routeWebSocket(
        `**/api/interactive/threads/${threadId}/stream*`,
        (ws) => {
          ws.close();
        },
      );
    }

    await page.route(
      `**/api/harness/threads/${threadId}/commands`,
      async (route) => {
        await route.fulfill({
          status: 429,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'USER_INTERACTIVE_LIMIT' }),
        });
      },
    );

    await loginAsPersona('ba');
    await page.goto(`/backlog/interview/${interviewId}`);
    await page.getByTestId('interview-message-input').fill('Third turn');
    await page.getByTestId('interview-message-input').press('Enter');

    await expect(
      page.getByTestId('interview-repo-not-ready'),
    ).toContainText(
      'You already have as many AI turns running or waiting as allowed. Finish or stop one before starting another.',
      { timeout: 10_000 },
    );
  });
});
