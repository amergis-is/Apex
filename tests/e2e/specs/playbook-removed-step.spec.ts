/**
 * Playbook data saved before Apex removed the `ingest-artifact` step and the
 * `design-doc.validation-requested` event (issue #372).
 *
 * The draft, the triggers, and the past run are seeded straight into the database, because the API
 * now refuses to create them. Only the Azure DevOps project list is stubbed.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Locator, Page } from '@playwright/test';
import { test, expect, SeedApi, selectE2eProject, E2E_PROJECT, PERSONA_OIDS } from '../support/fixtures';
import { hideQueryDevtools, stubAdoProjects } from '../support/api-stubs';
import { DEFAULT_ENABLED_MENU_VIEWS } from '../../../src/shared/types/menuSettings';

const REMOVED_STEP = 'ingest-artifact';
const REMOVED_EVENT = 'design-doc.validation-requested';
const UNKNOWN_TYPE_ERROR = `Unknown Playbook step type "${REMOVED_STEP}".`;

const OLD_GRAPH = {
  nodes: [
    { id: 'start', stepType: 'notify', title: 'Start', config: { title: 'Started' } },
    {
      id: 'ingest',
      stepType: REMOVED_STEP,
      title: 'Save the scorecard',
      config: { documentType: 'design_doc', documentId: 'doc-1', validationThreadId: 'thread-1' },
    },
    { id: 'finish', stepType: 'notify', title: 'Finish', config: { title: 'Finished' } },
  ],
  edges: [{ from: 'start', to: 'ingest' }, { from: 'ingest', to: 'finish' }],
};

async function expectNoSeriousAxeViolations(page: Page, include: string, exclude?: string): Promise<void> {
  // A fade-in lowers contrast until it ends, so scan the final colours.
  await page.addStyleTag({
    content: '*, *::before, *::after { animation: none !important; transition: none !important; }',
  });
  const scan = new AxeBuilder({ page }).include(include).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']);
  if (exclude) scan.exclude(exclude);
  const results = await scan.analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === 'critical' || violation.impact === 'serious')
    .map((violation) => `${violation.id}: ${violation.nodes.map((node) => node.html).join(' | ')}`);
  expect(serious).toEqual([]);
}

/** Moves focus with the Tab key only, so the test fails if a control cannot be reached that way. */
async function tabTo(page: Page, target: Locator): Promise<void> {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 150; presses += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${target}`);
}

async function pressOn(page: Page, target: Locator, key = 'Enter'): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.press(key);
}

/** Drags from the right edge of one step to the left edge of another. */
async function connect(page: Page, from: string, to: string): Promise<void> {
  const source = await page.locator(`.react-flow__node[data-id="${from}"] .react-flow__handle.source`).boundingBox();
  const target = await page.locator(`.react-flow__node[data-id="${to}"] .react-flow__handle.target`).boundingBox();
  if (!source || !target) throw new Error(`Cannot find the handles of ${from} and ${to}`);
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 12 });
  await page.mouse.up();
}

test.describe('Playbook data that uses a removed step or event', () => {
  let pageErrors: string[];

  test.beforeEach(async ({ page, e2eApi }) => {
    pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await SeedApi.setMenuSettings(e2eApi, E2E_PROJECT, [...DEFAULT_ENABLED_MENU_VIEWS, 'playbooks']);
    await stubAdoProjects(page);
    await hideQueryDevtools(page);
    await selectE2eProject(page);
  });

  test.afterEach(async ({ e2eApi }) => {
    await SeedApi.reset(e2eApi);
    expect(pageErrors).toEqual([]);
  });

  test('an author opens the old draft, is refused publish and connect, then deletes the step, saves, and publishes', async ({
    page,
    loginAsPersona,
    e2eApi,
  }) => {
    const { definition } = await SeedApi.seedPlaybookLifecycle(e2eApi, {
      project: E2E_PROJECT,
      authorId: PERSONA_OIDS.ba,
      viewerId: PERSONA_OIDS.qa,
      name: `Removed step draft ${Date.now()}`,
      graph: OLD_GRAPH,
    });
    await loginAsPersona('ba');
    await page.goto(`/playbooks/definitions/${definition.id}`);

    const oldStep = page.getByTestId(`playbook-canvas-node-${REMOVED_STEP}`);
    await expect(oldStep).toContainText(REMOVED_STEP, { timeout: 20_000 });
    await expect(page.getByTestId(`playbook-palette-${REMOVED_STEP}`)).toHaveCount(0);
    // The issue summary button already fails colour contrast on every draft that has a problem. The
    // scan of the repaired draft at the end of this test excludes nothing.
    await expectNoSeriousAxeViolations(
      page, '[data-testid="playbook-canvas-page"]', '[data-testid="playbook-issue-summary-toggle"]',
    );

    await oldStep.click();
    const inspector = page.getByTestId('playbook-step-inspector');
    await expect(inspector.getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true');
    await expect(inspector.getByLabel('Step config JSON')).toHaveValue(/"documentId": "doc-1"/);

    const refused = page.waitForResponse((response) => response.url().includes('/publish'));
    await page.getByTestId('playbook-canvas-publish').click();
    expect((await refused).status()).toBe(400);
    const status = page.getByTestId('playbook-canvas-status');
    await expect(status).toHaveRole('alert');
    await expect(status).toContainText(`"ingest"`);
    await expect(status).toContainText(`"${REMOVED_STEP}"`);

    await inspector.getByTestId('playbook-inspector-close').click();
    await connect(page, 'start', 'finish');
    const connectionError = page.getByTestId('playbook-canvas-connection-error');
    await expect(connectionError).toContainText('Connection not allowed');
    await expect(connectionError).toContainText(REMOVED_STEP);
    await page.getByTestId('playbook-canvas-connection-dismiss').click();
    await expect(page.locator('.react-flow__edge')).toHaveCount(2);

    await oldStep.click();
    await inspector.getByRole('button', { name: /delete|remove/i }).click();
    await expect(oldStep).toHaveCount(0);
    await expect(page.locator('.react-flow__edge')).toHaveCount(0);
    await connect(page, 'start', 'finish');
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    await expect(connectionError).toHaveCount(0);
    await page.getByTestId('playbook-canvas-save-draft').click();
    await expect(page.getByTestId('playbook-canvas-save-state')).toHaveText('All changes saved');

    await page.reload();
    await expect(page.getByTestId('playbook-canvas-node-notify')).toHaveCount(2, { timeout: 20_000 });
    await expect(oldStep).toHaveCount(0);
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    await expect(page.getByTestId('playbook-issue-summary-toggle')).toHaveCount(0);
    await expectNoSeriousAxeViolations(page, '[data-testid="playbook-canvas-page"]');

    // Version 1 shows that the refused publish stored nothing, and that the step was its only cause.
    await page.getByTestId('playbook-canvas-publish').click();
    await expect(status).toHaveText('Published version 1.');
  });

  test('an author repairs one old trigger and deletes another with the keyboard only', async ({
    page,
    loginAsPersona,
    e2eApi,
  }) => {
    const { definition, triggers } = await SeedApi.seedPlaybookLifecycle(e2eApi, {
      project: E2E_PROJECT,
      authorId: PERSONA_OIDS.ba,
      viewerId: PERSONA_OIDS.qa,
      name: `Removed event triggers ${Date.now()}`,
      triggers: [
        { name: 'Repair me', eventType: REMOVED_EVENT },
        { name: 'Delete me', eventType: REMOVED_EVENT },
      ],
    });
    const repairId = triggers.find((trigger) => trigger.name === 'Repair me')!.id;
    const deleteId = triggers.find((trigger) => trigger.name === 'Delete me')!.id;
    await loginAsPersona('ba');
    await page.goto(`/playbooks/${definition.id}/edit`);

    const row = page.getByTestId(`playbook-trigger-row-${repairId}`);
    await expect(row).toContainText(REMOVED_EVENT, { timeout: 20_000 });
    await pressOn(page, page.getByTestId(`playbook-trigger-edit-${repairId}`));

    const event = page.getByRole('combobox', { name: 'Event' });
    await expect(event).toHaveValue(REMOVED_EVENT);
    const savedOption = event.locator(`option[value="${REMOVED_EVENT}"]`);
    await expect(savedOption).toHaveAttribute('disabled', '');
    await expect(savedOption).toHaveText(`${REMOVED_EVENT} (no longer supported)`);
    await expect(event).toHaveAccessibleDescription(/no longer supports this event/);
    await expect(event).toHaveAttribute('aria-describedby', 'playbook-trigger-event-note');
    await expectNoSeriousAxeViolations(page, '[data-testid="playbook-trigger-form"]');

    const refused = page.waitForResponse(
      (response) => response.url().includes(`/triggers/${repairId}`) && response.request().method() === 'PUT',
    );
    await pressOn(page, page.getByTestId('playbook-trigger-save'));
    const refusal = await refused;
    expect(refusal.status()).toBe(400);
    const { error } = (await refusal.json()) as { error: string };
    await expect(page.getByTestId('playbook-trigger-form').getByRole('alert')).toHaveText(error);
    await expect(event).toHaveValue(REMOVED_EVENT);

    // From the disabled option at the top of the list, the down arrow picks the first supported event.
    await pressOn(page, event, 'ArrowDown');
    await expect(event).toHaveValue('interview.brief-completed');
    await expect(page.getByTestId('playbook-trigger-event-note')).toHaveCount(0);
    await pressOn(page, page.getByTestId('playbook-trigger-save'));
    await expect(page.getByTestId('playbook-trigger-form')).toHaveAttribute('data-mode', 'create');

    await page.reload();
    await expect(row).toContainText('interview.brief-completed', { timeout: 20_000 });

    await pressOn(page, page.getByTestId(`playbook-trigger-delete-${deleteId}`));
    await pressOn(page, page.getByTestId(`playbook-trigger-delete-confirm-${deleteId}`));
    await expect(page.getByTestId(`playbook-trigger-row-${deleteId}`)).toHaveCount(0);
    await page.reload();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(`playbook-trigger-row-${deleteId}`)).toHaveCount(0);
  });

  test('a past run that failed at the removed step opens with its raw type name', async ({
    page,
    loginAsPersona,
    e2eApi,
  }) => {
    const { run } = await SeedApi.seedPlaybookLifecycle(e2eApi, {
      project: E2E_PROJECT,
      authorId: PERSONA_OIDS.ba,
      viewerId: PERSONA_OIDS.qa,
      name: `Removed step run ${Date.now()}`,
      published: true,
      graph: OLD_GRAPH,
      pastRun: {
        status: 'failed',
        steps: [
          { stepId: 'start', stepType: 'notify', status: 'completed' },
          { stepId: 'ingest', stepType: REMOVED_STEP, status: 'failed', output: { error: UNKNOWN_TYPE_ERROR } },
        ],
      },
    });
    await loginAsPersona('ba');
    await page.goto(`/playbooks/runs/${run!.id}`);

    const failedStep = page.getByTestId('playbook-run-console-step').filter({ hasText: 'Save the scorecard' });
    await expect(failedStep).toHaveCount(1, { timeout: 20_000 });
    await failedStep.click();
    const workspace = page.getByTestId('playbook-run-console-workspace');
    await expect(workspace).toHaveAttribute('data-status', 'failed');
    await expect(workspace.getByText(REMOVED_STEP, { exact: true })).toBeVisible();
    await expect(workspace).toContainText(UNKNOWN_TYPE_ERROR);
  });
});
