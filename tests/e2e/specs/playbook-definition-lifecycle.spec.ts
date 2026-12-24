/**
 * @smoke
 * AC: PBI-006 (a), (c), (d)
 *
 * Critical thin-editor workflow for FEAT-007.
 */
import {
  test,
  expect,
  SeedApi,
  E2E_PROJECT,
  PERSONA_OIDS,
} from '../support/fixtures';
import { stubAdoProjects } from '../support/api-stubs';
import { DEFAULT_ENABLED_MENU_VIEWS } from '../../../src/shared/types/menuSettings';

test.describe('Playbook definition lifecycle @smoke', () => {
  test.beforeEach(async ({ e2eApi }) => {
    await SeedApi.setMenuSettings(e2eApi, E2E_PROJECT, [...DEFAULT_ENABLED_MENU_VIEWS, 'playbooks']);
  });

  test.afterEach(async ({ e2eApi }) => {
    await SeedApi.reset(e2eApi);
  });

  test('an author saves, publishes, retains the draft, and keeps version 1 current after another edit', async ({
    page,
    loginAsPersona,
    e2eApi,
  }) => {
    const fixture = await SeedApi.seedPlaybookLifecycle(e2eApi, {
      project: E2E_PROJECT,
      authorId: PERSONA_OIDS.ba,
      viewerId: PERSONA_OIDS.qa,
      name: `Lifecycle author smoke ${Date.now()}`,
    });

    await stubAdoProjects(page);
    await page.addInitScript((project) => {
      window.localStorage.setItem('selectedProject', project);
      window.localStorage.setItem('selectedAreaPath', project);
    }, E2E_PROJECT);
    await loginAsPersona('ba');
    await page.goto('/playbooks');

    // The landing page lists the Playbook, and its card opens the dashboard.
    await page.getByTestId(`playbook-card-${fixture.definition.id}`).click({ timeout: 20_000 });
    await expect(page.getByTestId('playbook-dashboard')).toBeVisible({ timeout: 20_000 });

    await page.goto(`/playbooks/${fixture.definition.id}/edit`);
    await expect(page.getByTestId('playbook-edit-page')).toBeVisible({ timeout: 20_000 });
    await page.getByText('Advanced graph JSON').click();

    const editor = page.getByTestId('playbook-draft-editor');
    const savedGraph = JSON.stringify({
      nodes: [{
        id: 'announce',
        stepType: 'notify',
        title: 'Announce',
        config: { title: 'published snapshot' },
      }],
      edges: [],
    }, null, 2);
    await editor.fill(savedGraph);
    await page.getByTestId('playbook-draft-save').click();
    await expect(page.getByTestId('playbook-definition-status')).toContainText('Draft saved');

    await page.getByTestId('playbook-draft-publish').click();
    await expect(page.getByTestId('playbook-version-current')).toContainText('Current');
    await expect(editor).toBeEditable();
    await expect(page.getByTestId('playbook-definition-status')).toContainText('Draft retained');

    await editor.fill(savedGraph.replace('published snapshot', 'edited after v1'));
    await page.getByTestId('playbook-draft-save').click();
    await expect(page.getByTestId('playbook-version-list')).toContainText('Version 1');
    await expect(page.getByTestId('playbook-version-current')).toContainText('Current');
  });

  test('a Playbook role grant without platform admin does not open Playbooks', async ({
    page,
    loginAsPersona,
    e2eApi,
  }) => {
    const fixture = await SeedApi.seedPlaybookLifecycle(e2eApi, {
      project: E2E_PROJECT,
      authorId: PERSONA_OIDS.ba,
      viewerId: PERSONA_OIDS.qa,
      name: `Lifecycle viewer smoke ${Date.now()}`,
      published: true,
    });

    await stubAdoProjects(page);
    await page.addInitScript((project) => {
      window.localStorage.setItem('selectedProject', project);
      window.localStorage.setItem('selectedAreaPath', project);
    }, E2E_PROJECT);
    await loginAsPersona('qa');

    for (const path of ['/playbooks', `/playbooks/${fixture.definition.id}/edit`]) {
      await page.goto(path);
      await expect(page.getByTestId('route-not-found')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('playbooks-manage-page')).toHaveCount(0);
      await expect(page.getByTestId('playbook-edit-page')).toHaveCount(0);
    }
  });
});
