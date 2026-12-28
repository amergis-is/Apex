import { test, expect, SeedApi } from '../support/fixtures';
import { stubAdoProjects, suppressSseStreams } from '../support/api-stubs';
import type { PlatformAdminAccessRequest } from '../../../src/shared/types/platformAdmin';

test.use({
  viewport: { width: 1440, height: 900 },
  video: { mode: 'on', size: { width: 1440, height: 900 } },
});

test.describe('FEAT-003 Access Requests Review (VT-20)', () => {
  test.afterEach(async ({ e2eApi }) => {
    await SeedApi.reset(e2eApi);
  });

  test('super admin reviews mixed free-text and legacy cards and accepts a free-text request', async ({
    page,
    loginAsPersona,
    e2eApi,
  }) => {
    const seeded = await SeedApi.seedObservabilityTelemetry(e2eApi, {
      project: 'Apex',
      superAdminEmail: 'po-dev@localhost',
    });
    expect(seeded.ok).toBe(true);

    await suppressSseStreams(page);
    await stubAdoProjects(page, [{ id: 'apex', name: 'Apex' }, { id: 'maxview', name: 'MaxView' }]);

    await page.addInitScript(() => {
      window.localStorage.setItem('selectedProject', 'Apex');
      window.localStorage.setItem('selectedAreaPath', 'Apex');
    });

    const pendingRequests: PlatformAdminAccessRequest[] = [
      {
        id: 'req-free-text-1',
        userId: 'user-alex',
        email: 'arivera@amergis.com',
        displayName: 'Alex Rivera',
        project: null,
        reason: 'Need access to MaxView and MatterWorx for Q2 sprint planning and backlog triage.',
        status: 'pending',
        requestedAt: '2026-12-21T15:30:00.000Z',
        reviewedAt: null,
        reviewedBy: null,
      },
      {
        id: 'req-legacy-1',
        userId: 'user-jordan',
        email: 'jlee@amergis.com',
        displayName: 'Jordan Lee',
        project: 'MaxView',
        reason: null,
        status: 'pending',
        requestedAt: '2026-12-21T14:15:00.000Z',
        reviewedAt: null,
        reviewedBy: null,
      },
    ];

    await page.route('**/api/platform-admin/access-requests**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());

      if (request.method() === 'POST' && url.pathname.endsWith('/approve')) {
        const segments = url.pathname.split('/');
        const requestId = decodeURIComponent(segments[segments.length - 2] ?? '');
        const idx = pendingRequests.findIndex((r) => r.id === requestId);
        const target = idx >= 0 ? pendingRequests.splice(idx, 1)[0] : null;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            target
              ? {
                  ...target,
                  status: 'approved',
                  reviewedAt: new Date().toISOString(),
                  reviewedBy: 'po-dev@localhost',
                }
              : { id: requestId, status: 'approved' },
          ),
        });
        return;
      }

      if (request.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ requests: pendingRequests }),
        });
        return;
      }

      await route.continue();
    });

    await loginAsPersona('product-owner');
    await page.goto('/platform-admin');

    const accessTab = page.getByTestId('platform-admin-tab-access');
    await expect(accessTab).toBeVisible({ timeout: 15_000 });

    const cards = page.locator('[data-testid^="platform-admin-access-card-"]');
    await expect(cards).toHaveCount(2);

    await expect(page.getByTestId('platform-admin-access-type-req-free-text-1')).toHaveText('Free-text request');
    await expect(page.getByTestId('platform-admin-access-reason-req-free-text-1')).toContainText(
      'Need access to MaxView and MatterWorx',
    );
    await expect(page.getByTestId('platform-admin-access-assign-note-req-free-text-1')).toBeVisible();

    await expect(page.getByTestId('platform-admin-access-type-req-legacy-1')).toHaveText('Project request');
    await expect(page.getByTestId('platform-admin-access-project-req-legacy-1')).toHaveText('MaxView');

    await page.getByTestId('platform-admin-access-approve-req-free-text-1').click();

    await expect(cards).toHaveCount(1);
    await expect(page.getByTestId('platform-admin-access-card-req-free-text-1')).toHaveCount(0);
    await expect(page.getByTestId('platform-admin-access-card-req-legacy-1')).toBeVisible();
  });
});
