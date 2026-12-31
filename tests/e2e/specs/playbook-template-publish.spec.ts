/**
 * @smoke
 * A shipped template must work in a project that has never used Playbooks: add it, complete the
 * project setup it names, edit a step on the canvas, save and publish. No agent runs.
 */
import { test, expect, SeedApi, PERSONA_OIDS } from '../support/fixtures';
import { stubAdoProjects } from '../support/api-stubs';
import { DEFAULT_ENABLED_MENU_VIEWS } from '../../../src/shared/types/menuSettings';

const TEMPLATE = 'agent-skills-to-pr';
// The reset keeps installed Playbooks, so each run needs a project that has none.
const PROJECT = `[E2E] New project ${Date.now()}`;
const REPOSITORY = { project: PROJECT, skillProvider: 'github', skillRepo: 'example/new-project', skillBranch: 'main' };

test.describe('Playbook template publish @smoke', () => {
  test.beforeEach(async ({ e2eApi }) => {
    await SeedApi.setMenuSettings(e2eApi, PROJECT, [...DEFAULT_ENABLED_MENU_VIEWS, 'playbooks']);
  });

  test.afterEach(async ({ e2eApi }) => {
    await SeedApi.reset(e2eApi);
  });

  test('an author adds a template, edits a step, saves and publishes it with every arrow in place', async ({
    page,
    loginAsPersona,
    e2eApi,
  }) => {
    // Three full page loads through the dev server take most of the default 30 seconds.
    test.setTimeout(90_000);
    // This seed also gives the persona the Playbook author role.
    await SeedApi.seedPlaybookLifecycle(e2eApi, {
      project: PROJECT,
      authorId: PERSONA_OIDS.ba,
      viewerId: PERSONA_OIDS.qa,
      name: `Template author smoke ${Date.now()}`,
    });
    await stubAdoProjects(page, [{ id: 'e2e-new-project', name: PROJECT }]);
    await page.addInitScript((project) => {
      window.localStorage.setItem('selectedProject', project);
      window.localStorage.setItem('selectedAreaPath', project);
    }, PROJECT);
    await loginAsPersona('ba');

    await page.goto('/playbooks');
    await page.getByTestId('playbook-template-browse').click({ timeout: 20_000 });
    await page.getByTestId(`playbook-template-install-${TEMPLATE}`).click();
    await page.waitForURL(/\/playbooks\/[0-9a-f-]{36}/);
    const definitionId = page.url().match(/[0-9a-f-]{36}/)![0];

    await page.goto(`/playbooks/definitions/${definitionId}`);
    const arrows = page.locator('[data-testid^="rf__edge-"]');
    await expect(arrows).toHaveCount(12, { timeout: 20_000 });
    await page.getByTestId('playbook-setup-summary-toggle').click();
    await expect(page.getByTestId('playbook-setup-summary-list')).toContainText('default GitHub repository');
    await expect(page.getByTestId('playbook-issue-summary-toggle')).toHaveCount(0);

    const settings = await page.request.post('/api/admin/project-settings', {
      data: { ...REPOSITORY, friendlyName: '[E2E] Repository', isDefault: true, cloudAgentTargetBranch: 'main' },
    });
    expect(settings.status()).toBe(201);
    await page.reload();
    await expect(arrows).toHaveCount(12, { timeout: 20_000 });

    await page.getByTestId('rf__node-report').click();
    await page.getByTestId('playbook-inspector-title').fill('Tell the author the result');
    await page.getByTestId('playbook-canvas-save-draft').click();
    await expect(page.getByTestId('playbook-canvas-status')).toContainText('Draft saved');
    await expect(page.getByTestId('playbook-issue-summary-toggle')).toHaveCount(0);

    // Cloud Development is off in the test database. That stops a run, but not a publish.
    await page.getByTestId('playbook-canvas-publish').click();
    await expect(page.getByTestId('playbook-canvas-status')).toContainText('Published version 1');

    await page.reload();
    await expect(arrows).toHaveCount(12, { timeout: 20_000 });
    await expect(page.getByTestId('rf__node-report')).toContainText('Tell the author the result');
  });
});
