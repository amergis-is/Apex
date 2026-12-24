/**
 * Project integrations journey.
 * Remote MCP discovery is stubbed in E2E mode. No live MCP server or model call.
 * The prebuilt-connector ask flow stays covered by mcpServerReads.test.ts.
 */
import { test, expect, SeedApi, E2E_PROJECT, PERSONA_OIDS } from '../support/fixtures';
import { stubAdoProjects } from '../support/api-stubs';
import { SidebarPage } from '../pages/sidebar.page';
import { ProjectSelectorPage } from '../pages/project-selector.page';
import { McpServersPage } from '../pages/mcp-servers.page';

const OTHER_PROJECT = 'MatterWorx';
const CONNECTION_NAME = '[E2E] MaxView Tickets MCP';
const MCP_URL = 'https://mcp.example.com/mcp';
const SECRET_NAME = 'TOKEN';
const CREDENTIAL = 'sk_test_e2e_secret_99';

test.use({ video: 'on' });

test.describe('project integrations', () => {
  test.afterEach(async ({ e2eApi }) => {
    await SeedApi.seedMcpServersAccess(e2eApi, {
      enabled: false,
      projects: [E2E_PROJECT, OTHER_PROJECT],
      grants: [],
    }).catch(() => undefined);
    await SeedApi.reset(e2eApi);
  });

  test('hides the module, denies management, creates a remote MCP server, tests it, isolates projects, and enables chat', async ({
    page,
    loginAsPersona,
    e2eApi,
  }) => {
    await stubAdoProjects(page);
    await loginAsPersona('developer');

    const selector = new ProjectSelectorPage(page);
    const sidebar = new SidebarPage(page);
    const mcpServers = new McpServersPage(page);

    await selector.goto();
    if (!page.url().includes('/home')) {
      await selector.selectProject(E2E_PROJECT);
    }
    await sidebar.waitForReady();

    await expect(mcpServers.navItem()).toHaveCount(0);
    const hidden = await page.request.get(`/api/projects/${encodeURIComponent(E2E_PROJECT)}/mcp-servers`);
    expect(hidden.status()).toBe(404);

    await SeedApi.seedMcpServerProviderStub(e2eApi);
    await SeedApi.seedMcpServersAccess(e2eApi, {
      enabled: true,
      projects: [E2E_PROJECT, OTHER_PROJECT],
      grants: [
        {
          userId: PERSONA_OIDS.developer,
          project: E2E_PROJECT,
          permissions: ['mcp-servers:view'],
        },
        {
          userId: PERSONA_OIDS.manager,
          project: E2E_PROJECT,
          permissions: ['mcp-servers:view', 'mcp-servers:manage'],
        },
        {
          userId: PERSONA_OIDS.manager,
          project: OTHER_PROJECT,
          permissions: ['mcp-servers:view', 'mcp-servers:manage'],
        },
      ],
    });

    await page.reload();
    await sidebar.waitForReady();
    await expect(mcpServers.navItem()).toBeVisible();
    await mcpServers.open();
    await expect(page.getByTestId('mcp-servers-create-form')).toHaveCount(0);
    await expect(page.getByTestId('mcp-servers-add')).toHaveCount(0);

    const denied = await page.request.post(`/api/projects/${encodeURIComponent(E2E_PROJECT)}/mcp-servers`, {
      data: {
        name: CONNECTION_NAME,
        provider: 'custom',
        mcpUrl: MCP_URL,
        headers: {},
        secrets: [{ name: SECRET_NAME, value: CREDENTIAL }],
        toolNames: [],
        authMode: 'secret',
        allowedUserIds: [],
      },
    });
    expect(denied.status()).toBe(403);

    await loginAsPersona('manager');
    await selector.goto();
    if (!page.url().includes('/home')) {
      await selector.selectProject(E2E_PROJECT);
    }
    await sidebar.waitForReady();
    await mcpServers.open();
    await mcpServers.createRemoteServer(CONNECTION_NAME, MCP_URL, SECRET_NAME, CREDENTIAL);

    const row = mcpServers.connectionRow(CONNECTION_NAME);
    await expect(row).toBeVisible();
    await expect(row).toContainText('Inactive');
    await expect(page.locator('body')).not.toContainText(CREDENTIAL);

    const listed = await page.request.get(`/api/projects/${encodeURIComponent(E2E_PROJECT)}/mcp-servers`);
    expect(listed.status()).toBe(200);
    const listBody = (await listed.json()) as {
      connections: Array<{ name: string; credentialHint: string }>;
    };
    const created = listBody.connections.find((connection) => connection.name === CONNECTION_NAME);
    expect(created?.credentialHint).toBe('••••t_99');
    expect(JSON.stringify(listBody)).not.toContain(CREDENTIAL);

    await mcpServers.openConnection(CONNECTION_NAME);
    await expect(page.getByTestId(`mcp-servers-remove-saved-secret-${SECRET_NAME}`)).toBeVisible();
    await expect(page.getByTestId('mcp-servers-secret-value')).toHaveValue('');

    await mcpServers.testSelectedServer();
    await expect(page.getByTestId('mcp-servers-detail-status')).toContainText('Usable');
    await expect(page.getByTestId('mcp-servers-tool-lookup_ticket')).toBeVisible();
    await expect(mcpServers.chatSelectedButton()).toBeEnabled();

    await page.getByTestId('app-header-brand').click();
    await selector.waitForReady();
    await selector.selectProject(OTHER_PROJECT);
    await sidebar.waitForReady();
    await mcpServers.open();
    await expect(page.getByText(CONNECTION_NAME)).toHaveCount(0);
    await expect(page.getByTestId('mcp-servers-empty')).toBeVisible();

    await page.getByTestId('app-header-brand').click();
    await selector.waitForReady();
    await selector.selectProject(E2E_PROJECT);
    await sidebar.waitForReady();
    await mcpServers.open();
    await expect(mcpServers.connectionRow(CONNECTION_NAME)).toContainText('Usable');
    await expect(page.locator('body')).not.toContainText(CREDENTIAL);
  });
});
