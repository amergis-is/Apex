/**
 * Home to-dos on Agent Home — persistence against the real API.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { test, expect, E2E_PROJECT, SeedApi } from '../support/fixtures';
import { stubAdoProjects } from '../support/api-stubs';

const emptyDashboardPayload = {
  incompletePipeline: { status: 'empty', data: { updatedAt: '2026-08-31T12:00:00Z', groups: [] } },
  artifactCycleTime: { status: 'empty', data: {} },
  myWork: { status: 'empty', data: { ready: 0, inProgress: 0, cycleTime: { medianDays: null, sampleSize: 0, windowDays: 90 } } },
  openBugsOnPbis: { status: 'empty', data: { totalOpenBugs: 0, rows: [] } },
  bugToPbiRatio: { status: 'empty', data: { bugCount: 0, pbiCount: 0, ratio: null, windowDays: 90 } },
  devToProduction: { status: 'empty', data: { medianDays: null, sampleSize: 0, windowDays: 90 } },
};

async function forceHomeTodosFlag(page: Page, on: boolean): Promise<void> {
  await page.route('**/api/feature-flags/evaluate*', async (route) => {
    const response = await route.fetch();
    const data = (await response.json().catch(() => ({}))) as { flags?: Record<string, boolean> };
    await route.fulfill({
      response,
      json: { ...data, flags: { ...(data.flags ?? {}), 'home-todos': on } },
    });
  });
}

async function stubHomeComposer(page: Page): Promise<void> {
  await stubAdoProjects(page);
  await page.route('**/api/skills/list*', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
  });
  await page.route('**/api/home-dashboard?project=*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(emptyDashboardPayload),
    });
  });
  await page.route('**/api/skill-config?*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'e2e-skill-config',
        project: E2E_PROJECT,
        friendlyName: E2E_PROJECT,
        quickSkillPills: [{ label: 'Grill', skillPath: '/grill-with-docs', model: 'gpt-4.1' }],
        quickMcpPills: [],
        homePillsConfigured: true,
      }),
    });
  });
}

test.describe('Home to-dos @home-todos', () => {
  test.beforeEach(async ({ e2eApi }) => {
    await SeedApi.setHomeTodosFlag(e2eApi, { enabled: true, projects: [E2E_PROJECT] });
  });

  test.afterEach(async ({ e2eApi }) => {
    await SeedApi.reset(e2eApi);
  });

  test('adds, persists after reload, completes, deletes, and clears completed', async ({
    page,
    loginAsPersona,
  }) => {
    await forceHomeTodosFlag(page, true);
    await stubHomeComposer(page);
    await loginAsPersona('developer');
    await page.goto('/home');
    await expect(page.getByTestId('chat-agent-home-hold')).toBeVisible();
    await expect(page.getByTestId('home-todos-card')).toBeVisible();

    const title = `[E2E] home-todos ${Date.now()}`;
    await page.getByTestId('home-todos-input').fill(title);
    await page.getByTestId('home-todos-add').click();
    await expect(page.getByTestId('home-todos-row').filter({ hasText: title })).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('home-todos-card')).toBeVisible();
    const row = page.getByTestId('home-todos-row').filter({ hasText: title });
    await expect(row).toBeVisible();

    await row.getByTestId('home-todos-complete').check();
    await expect(row.getByTestId('home-todos-clear-completed')).toBeVisible();
    await page.getByTestId('home-todos-clear-completed').click();
    await expect(page.getByTestId('home-todos-row').filter({ hasText: title })).toHaveCount(0);
  });

  test('flag off hides the card for a normal user', async ({ page, loginAsPersona, e2eApi }) => {
    await SeedApi.setHomeTodosFlag(e2eApi, { enabled: false, projects: [] });
    await forceHomeTodosFlag(page, false);
    await stubHomeComposer(page);
    await loginAsPersona('developer');
    await page.goto('/home');
    await expect(page.getByTestId('chat-agent-home-hold')).toBeVisible();
    await expect(page.getByTestId('home-todos-card')).toHaveCount(0);
  });

  test('@a11y card has no serious axe violations', async ({ page, loginAsPersona }) => {
    await forceHomeTodosFlag(page, true);
    await stubHomeComposer(page);
    await loginAsPersona('developer');
    await page.goto('/home');
    await expect(page.getByTestId('home-todos-card')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .include('[data-testid="home-todos-card"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    const serious = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
    expect(serious).toEqual([]);
  });
});