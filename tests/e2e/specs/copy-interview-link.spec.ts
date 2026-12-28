/**
 * Copy interview link.
 * PBI-001 AC-0, PBI-003 AC-1, PBI-004 AC-0.
 */
import type { Page } from '@playwright/test';
import { test, expect, PERSONA_OIDS } from '../support/fixtures';
import { stubAdoProjects, suppressBetaAnnouncement } from '../support/api-stubs';

const INTERVIEW_ID = 'e2e-copy-link';
const INTERVIEW_TITLE = 'E2E shared interview';

function interviewRecord(authorId: string) {
  return {
    id: INTERVIEW_ID,
    chatThreadId: 'thread-e2e-copy-link',
    authorId,
    authorName: 'BA',
    title: INTERVIEW_TITLE,
    project: 'MaxView',
    repo: 'MaxView',
    status: 'in_progress',
    prdCount: 0,
    prds: [],
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  };
}

async function stubInterviewOpen(page: Page, status: number, authorId: string) {
  await page.route(`**/api/interviews/${INTERVIEW_ID}`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    if (status !== 200) {
      await route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ error: status === 404 ? 'Interview not found' : 'Forbidden' }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(interviewRecord(authorId)),
    });
  });
  await page.route('**/api/feature-flags/evaluate**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ flags: { 'copy-interview-link': true } }),
    });
  });
  await page.route('**/api/links/project**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ project: 'MaxView' }),
    });
  });
}

test.describe('Copy interview link', () => {
  test('PBI-003 AC-1 a signed-out person is asked to sign in and keeps the Interview address', async ({ page }) => {
    await page.goto(`/backlog/interview/${INTERVIEW_ID}`);
    await expect(page.getByRole('button', { name: /sign in with amergis sso/i })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/backlog/interview/${INTERVIEW_ID}`));
  });

  test('PBI-001 AC-0 the owner copies the link and sees Link copied', async ({ page, loginAsPersona }) => {
    await suppressBetaAnnouncement(page);
    await stubAdoProjects(page);
    await stubInterviewOpen(page, 200, PERSONA_OIDS.ba);
    await loginAsPersona('ba');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`/backlog/interview/${INTERVIEW_ID}`);

    const button = page.getByTestId('copy-interview-link-btn');
    await expect(button).toBeVisible({ timeout: 15_000 });
    await button.click();
    await expect(page.getByText('Link copied')).toBeVisible({ timeout: 1000 });
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(`/backlog/interview/${INTERVIEW_ID}`);
    expect(copied).not.toContain('?project=');
  });

  test('PBI-004 AC-0 a signed-in person without access sees the unavailable state', async ({ page, loginAsPersona }) => {
    await suppressBetaAnnouncement(page);
    await stubAdoProjects(page);
    await stubInterviewOpen(page, 403, PERSONA_OIDS.ba);
    await loginAsPersona('developer');
    await page.goto(`/backlog/interview/${INTERVIEW_ID}`);

    await expect(page.getByTestId('interview-unavailable-state')).toBeVisible();
    await expect(page.getByRole('heading', { name: "This interview isn't available" })).toBeVisible();
    await expect(page.getByText(INTERVIEW_TITLE)).toHaveCount(0);
    await expect(page.getByTestId('copy-interview-link-btn')).toHaveCount(0);
  });
});
