import type { Page } from '@playwright/test';
import { dismissOverlays } from '../support/overlays';

export class McpServersPage {
  constructor(private readonly page: Page) {}

  navItem() {
    return this.page.getByTestId('nav-item-mcp-servers');
  }

  async open(): Promise<void> {
    await dismissOverlays(this.page);
    await this.navItem().click();
    await this.page.getByTestId('mcp-servers-screen').waitFor({ state: 'visible' });
  }

  /** Add a remote MCP server with one encrypted secret, then save it. */
  async createRemoteServer(
    name: string,
    url: string,
    secretName: string,
    secretValue: string,
  ): Promise<void> {
    await this.page.getByTestId('mcp-servers-add').click();
    await this.page.getByTestId('mcp-servers-create-form').waitFor({ state: 'visible' });
    await this.page.getByTestId('mcp-servers-name-input').fill(name);
    await this.page.getByTestId('mcp-servers-url-input').fill(url);
    await this.page.getByTestId('mcp-servers-auth-secret').check();
    await this.page.getByTestId('mcp-servers-secret-name').fill(secretName);
    await this.page.getByTestId('mcp-servers-secret-value').fill(secretValue);
    await this.page.getByTestId('mcp-servers-add-secret').click();
    await this.page.getByTestId('mcp-servers-save').click();
  }

  connectionRow(name: string) {
    return this.page.getByTestId('mcp-servers-connection-row').filter({ hasText: name });
  }

  /** Open a saved server in the detail editor. */
  async openConnection(name: string): Promise<void> {
    await this.connectionRow(name).getByRole('button', { name }).click();
    await this.page.getByTestId('mcp-servers-create-form').waitFor({ state: 'visible' });
  }

  /** Run "Test & Refresh Tools" for the server open in the detail editor. */
  async testSelectedServer(): Promise<void> {
    await this.page.getByTestId('mcp-servers-test-selected').click();
  }

  /** The detail-editor Chat button for the server open in the editor. */
  chatSelectedButton() {
    return this.page.getByTestId('mcp-servers-chat-selected');
  }
}
