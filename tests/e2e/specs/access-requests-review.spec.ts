import { test, expect } from '@playwright/test';

// DEFERRED: Playwright env unavailable in local Cursor session (requires aipilot_e2e DB + dev servers).
test.describe('FEAT-003 Access Requests Review (VT-20)', () => {
  test.skip('super admin reviews mixed free-text and legacy cards and accepts a free-text request', async ({ page }) => {
    await page.goto('/platform-admin');

    const accessTab = page.getByTestId('platform-admin-tab-access');
    await expect(accessTab).toBeVisible();

    const freeTextCards = page.locator('[data-testid^="platform-admin-access-card-"]');
    await expect(freeTextCards).toHaveCount(2);

    const freeTextApprove = page.locator('[data-testid^="platform-admin-access-approve-"]').first();
    await freeTextApprove.click();

    await expect(freeTextCards).toHaveCount(1);
  });
});
