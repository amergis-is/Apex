/**
 * AC: blossom-theme (#377, spec/SPEC-blossom-theme.md)
 *
 * Jest does not load real CSS, so this spec checks what a user sees with Blossom:
 * selection and restore, keyboard use, text contrast, leftover dark surfaces when the
 * operating system uses dark mode, the Releases and details panel dialogs, and the
 * Diagram canvas. It also confirms that other themes keep their fixed blue button.
 */
import AxeBuilder from '@axe-core/playwright';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import {
  test,
  expect,
  selectE2eProject,
  SeedApi,
  E2E_PROJECT,
  PERSONA_OIDS,
  type Persona,
} from '../support/fixtures';
import {
  hideQueryDevtools,
  stubAdoProjects,
  stubAdoWorkItems,
  suppressBetaAnnouncement,
  suppressSseStreams,
} from '../support/api-stubs';
import { CalendarPage } from '../pages/calendar.page';
import { PlanningReleasesPage } from '../pages/planning-releases.page';
import { SidebarPage } from '../pages/sidebar.page';

const COLOR_SCHEMES = ['light', 'dark'] as const;
const RELEASE_EPIC = { id: 801, version: '2027.01 Blossom Release' };
const CALENDAR_ITEM = { id: 4001, title: 'Blossom calendar item' };
const RELATED_ITEM_STATES = [
  'New',
  'Active',
  'In Pull Request',
  'Ready For Test',
  'Done',
  'Removed',
];
const FIXED_BLUE = 'rgb(0, 120, 212)';
const WHITE = 'rgb(255, 255, 255)';

/** Elements that are dark on purpose: the picker chips that show the dark themes. */
const DARK_BY_DESIGN = ['[data-testid^="profile-theme-option-"] i'];

function isoDate(daysFromToday: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

async function stubReleaseData(page: Page): Promise<void> {
  const epic = {
    ...RELEASE_EPIC,
    title: RELEASE_EPIC.version,
    status: 'In Progress',
    startDate: '2027-01-04',
    targetDate: '2027-01-29',
    description: 'Release used by the Blossom theme checks',
    tags: 'ReleaseVersion',
    totalItems: 2,
    completedItems: 1,
    greenItems: 1,
    amberItems: 0,
    redItems: 1,
    progress: 50,
    childItemsSummary: [],
  };
  const relatedItems = RELATED_ITEM_STATES.map((state, index) => ({
    id: 4100 + index,
    title: `Related item in ${state}`,
    state,
    workItemType: 'Product Backlog Item',
    assignedTo: 'Ada Lovelace',
    areaPath: E2E_PROJECT,
    iterationPath: E2E_PROJECT,
    changedDate: '2026-12-01T10:00:00.000Z',
    createdDate: '2026-12-01T10:00:00.000Z',
  }));

  await page.route(/\/api\/releases(?:\/|\?|$)/, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith('/api/releases/platforms') || pathname === '/api/releases/order') {
      return route.continue();
    }
    return route.fulfill({ json: pathname === '/api/releases/epics' ? [epic] : [] });
  });
  await page.route(/\/api\/(?:deployments|epics\/\d+\/children|features\/\d+\/children)/, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route(/\/api\/workitems\/(?:search|\d+\/)/, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/relations') || pathname.endsWith('/search')) {
      return route.fulfill({ json: relatedItems });
    }
    if (pathname.endsWith('/parent-epic')) return route.fulfill({ json: epic });
    if (pathname.endsWith('/discussions')) return route.fulfill({ json: { discussions: '' } });
    return route.fulfill({ json: [] });
  });
}

/** Same boundary as my-work-leftover-work.spec.ts, reduced to one item in each work state. */
async function stubMyWork(page: Page): Promise<void> {
  await page.route('**/api/dev-workbench/workitems*', (route) =>
    route.fulfill({
      json: ['New', 'In Progress', 'Done'].map((state, index) => ({
        id: 5100 + index,
        title: `My Work item in ${state}`,
        workItemType: index === 0 ? 'Feature' : 'Product Backlog Item',
        state,
        assignedTo: 'developer@example.com',
        project: E2E_PROJECT,
        tags: 'apex',
        cloudAgentEligibility: { allowed: true },
      })),
    }),
  );
  await page.route('**/api/dev-workbench/sessions*', (route) => route.fulfill({ json: [] }));
}

async function openApp(
  page: Page,
  e2eApi: APIRequestContext,
  loginAsPersona: (persona: Persona) => Promise<void>,
  theme?: string,
): Promise<void> {
  await suppressSseStreams(page);
  await suppressBetaAnnouncement(page);
  await hideQueryDevtools(page);
  await selectE2eProject(page);
  // `work-board` is left out so that Calendar reads the stubbed Azure DevOps items.
  await SeedApi.setMenuSettings(e2eApi, E2E_PROJECT, [
    'home',
    'calendar',
    'planning',
    'backlog',
    'my-work',
    'diagrams',
  ]);
  await stubAdoProjects(page);
  await stubAdoWorkItems(page, [
    {
      ...CALENDAR_ITEM,
      type: 'Product Backlog Item',
      state: 'Active',
      dueDate: isoDate(0),
      assignedTo: 'Ada Lovelace',
    },
    {
      id: 4002,
      title: 'Blossom calendar feature',
      type: 'Feature',
      state: 'New',
      targetDate: isoDate(0),
      assignedTo: 'Eve Quinn',
    },
    // Two months ahead: shown as a Roadmap card, but not in the 30-day agenda.
    {
      id: 4003,
      title: 'Blossom roadmap epic',
      type: 'Epic',
      state: 'In Progress',
      targetDate: isoDate(60),
    },
  ]);
  await stubReleaseData(page);
  await stubMyWork(page);
  if (theme) {
    await page.addInitScript((value) => window.localStorage.setItem('theme', value), theme);
  }
  await loginAsPersona('developer');
}

/** Scan final colors only: a fade or hover transition changes contrast while it runs. */
async function stopAnimations(page: Page): Promise<void> {
  await page.addStyleTag({
    content: '*, *::before, *::after { animation: none !important; transition: none !important; }',
  });
}

/** The `rgb()` value that a color token has on this page. */
async function tokenColor(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span');
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const { color } = getComputedStyle(probe);
    probe.remove();
    return color;
  }, token);
}

/** Visible elements with an opaque background that is darker than any Blossom surface. */
async function darkSurfaces(page: Page): Promise<string[]> {
  return page.evaluate((allowed) => {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas 2D is not available');

    const isDark = (color: string): boolean => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, alpha] = context.getImageData(0, 0, 1, 1).data;
      if (alpha < 255) return false;
      const [lr, lg, lb] = [r, g, b].map((channel) => {
        const value = channel / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb < 0.05;
    };

    return [...document.querySelectorAll<HTMLElement>('body, body *')]
      .filter((element) => {
        const { width, height } = element.getBoundingClientRect();
        return (
          width > 0 &&
          height > 0 &&
          element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          !allowed.some((selector) => element.matches(selector)) &&
          isDark(getComputedStyle(element).backgroundColor)
        );
      })
      .map((element) => {
        const { backgroundColor } = getComputedStyle(element);
        return `${element.tagName.toLowerCase()}.${element.getAttribute('class') ?? ''} ${backgroundColor}`;
      });
  }, DARK_BY_DESIGN);
}

/** AC 8: readable text and no dark surface. State labels are the one approved exception. */
async function expectReadable(page: Page, name: string): Promise<void> {
  const { violations } = await new AxeBuilder({ page })
    .withRules(['color-contrast'])
    .exclude('.related-item-state')
    .analyze();
  const lowContrast = violations.flatMap((violation) =>
    violation.nodes.map((node) => `${node.target.join(' ')}: ${node.any[0]?.message ?? node.html}`),
  );
  expect.soft(lowContrast, `${name}: text with low contrast`).toEqual([]);
  expect.soft(await darkSurfaces(page), `${name}: dark surfaces`).toEqual([]);
}

async function expectAccentButton(page: Page, button: Locator): Promise<void> {
  await page.mouse.move(0, 0);
  await expect(button).toHaveCSS('background-color', await tokenColor(page, '--accent-color'));
  await expect(button).toHaveCSS('color', await tokenColor(page, '--on-accent'));
  await button.hover();
  await expect(button).toHaveCSS('background-color', await tokenColor(page, '--accent-hover'));
}

/** The calendar opens in Agenda view, which has no event cards. */
async function showMonth(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Month', exact: true }).click();
  await expect(page.locator('.rbc-event').first()).toBeVisible();
}

async function openLinkedCalendarItem(page: Page): Promise<void> {
  await showMonth(page);
  await new CalendarPage(page).openDetailsPanel(CALENDAR_ITEM.title);
  await page.getByTestId('details-panel-related-items-header').click();
  await expect(page.locator('.related-item-state')).toHaveCount(RELATED_ITEM_STATES.length);
  await page.getByTestId('details-panel-link-to-release-header').click();
  await page.getByTestId('details-panel-link-select').selectOption(String(RELEASE_EPIC.id));
}

test.describe('Blossom theme', () => {
  test.afterEach(async ({ e2eApi }) => {
    await SeedApi.reset(e2eApi);
  });

  test('E1: a user selects Blossom on Profile and it stays after a reload', async ({
    page,
    e2eApi,
    loginAsPersona,
  }) => {
    await openApp(page, e2eApi, loginAsPersona);
    await page.goto('/profile');
    const html = page.locator('html');
    const card = page.getByTestId('profile-theme-option-blossom');
    await expect(html).toHaveAttribute('data-theme', 'amergis');
    await expect(page.getByTestId(/^profile-theme-option-/)).toHaveCount(7);

    const profileWrites: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET' && /\/api\/(me|profile)(\/|\?|$)/.test(request.url())) {
        profileWrites.push(`${request.method()} ${request.url()}`);
      }
    });
    await page.evaluate(() => Object.assign(window, { blossomNoReload: true }));
    await card.click();

    await expect(html).toHaveAttribute('data-theme', 'blossom');
    await expect(card).toHaveAttribute('aria-checked', 'true');
    expect(await page.evaluate(() => 'blossomNoReload' in window)).toBe(true);
    expect(await page.evaluate(() => window.localStorage.getItem('theme'))).toBe('blossom');

    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'blossom');
    await expect(page.getByTestId('profile-theme-category-classic')).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(card).toHaveAttribute('aria-checked', 'true');
    expect(profileWrites).toEqual([]);

    expect(await tokenColor(page, '--bg-page')).toBe(WHITE);
    await expect(page.locator('body')).toHaveCSS('background-color', WHITE);
    await expect(page.getByRole('navigation', { name: /main navigation/i })).toHaveCSS(
      'background-color',
      await tokenColor(page, '--bg-secondary'),
    );
  });

  for (const key of ['Space', 'Enter']) {
    test(`E2: a keyboard user reaches Blossom with Tab and selects it with ${key}`, async ({
      page,
      e2eApi,
      loginAsPersona,
    }) => {
      await openApp(page, e2eApi, loginAsPersona);
      await page.goto('/profile');
      const card = page.getByTestId('profile-theme-option-blossom');
      await expect(card).toBeVisible();
      await stopAnimations(page);

      await page.getByTestId('profile-theme-category-classic').focus();
      const isFocused = () => card.evaluate((element) => element === document.activeElement);
      for (let presses = 0; presses < 12 && !(await isFocused()); presses += 1) {
        await page.keyboard.press('Tab');
      }
      await expect(card).toBeFocused();
      await expect(card).toHaveCSS('outline-style', 'solid');
      await expect(card).toHaveCSS('outline-width', '2px');

      await page.keyboard.press(key);
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'blossom');
      await expect(card).toHaveAttribute('aria-checked', 'true');

      const { violations } = await new AxeBuilder({ page })
        .include('[aria-labelledby="profile-theme-heading"]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(
        violations
          .filter(({ impact }) => impact === 'critical' || impact === 'serious')
          .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.html).join(' ')}`),
      ).toEqual([]);
    });
  }

  for (const colorScheme of COLOR_SCHEMES) {
    test(`E3: main pages are readable when the operating system uses ${colorScheme} mode`, async ({
      page,
      e2eApi,
      loginAsPersona,
    }) => {
      test.setTimeout(120_000);
      await page.emulateMedia({ colorScheme });
      for (const status of ['in_progress', 'complete'] as const) {
        await SeedApi.seedInterview(e2eApi, {
          authorId: PERSONA_OIDS.developer,
          project: E2E_PROJECT,
          title: `Blossom interview ${status}`,
          status,
        });
      }
      for (const status of ['revision_requested', 'approved'] as const) {
        await SeedApi.seedPrd(e2eApi, {
          authorId: PERSONA_OIDS.developer,
          project: E2E_PROJECT,
          title: `Blossom PRD ${status}`,
          status,
        });
      }
      const prd = await SeedApi.seedPrd(e2eApi, {
        authorId: PERSONA_OIDS.developer,
        project: E2E_PROJECT,
        title: 'Blossom PRD pending_review',
        status: 'pending_review',
      });
      const designDoc = await SeedApi.seedDesignDoc(e2eApi, {
        prdId: prd.id,
        authorId: PERSONA_OIDS.developer,
        project: E2E_PROJECT,
        title: 'Blossom design document',
        status: 'pending_review',
        designContent: '# Design\n\n```mermaid\ngraph TD; A[Start]-->B[Finish]\n```\n',
      });
      await openApp(page, e2eApi, loginAsPersona, 'blossom');

      const pages: Array<{ path: string; ready: Locator }> = [
        { path: '/home', ready: page.getByRole('textbox').first() },
        { path: '/calendar', ready: page.getByText(CALENDAR_ITEM.title).first() },
        { path: '/backlog', ready: page.getByText('Blossom interview complete').first() },
        {
          path: `/backlog/prd/${prd.id}`,
          ready: page.getByRole('heading', { name: /blossom prd pending_review/i }),
        },
        {
          path: `/backlog/design-doc/${designDoc.id}`,
          ready: page.locator('svg[aria-roledescription]').first(),
        },
        { path: '/my-work', ready: page.getByText('My Work item in New').first() },
        { path: '/planning/roadmap', ready: page.locator('.health-badge').first() },
        { path: '/planning/releases', ready: page.getByText(RELEASE_EPIC.version).first() },
        { path: '/profile', ready: page.getByTestId('profile-theme-option-blossom') },
      ];
      for (const { path, ready } of pages) {
        await page.goto(path);
        await expect(ready).toBeVisible({ timeout: 20_000 });
        await expect(page).toHaveURL(new RegExp(path));
        await stopAnimations(page);
        await expectReadable(page, `${path} (${colorScheme})`);
        if (path === '/calendar') {
          await showMonth(page);
          await expectReadable(page, `${path} month view (${colorScheme})`);
        }
        if (path === '/planning/roadmap') {
          // axe skips content outside the scroll area, so scan again with a card in view.
          await ready.scrollIntoViewIfNeeded();
          await expectReadable(page, `${path} card (${colorScheme})`);
        }
        if (path === '/backlog') {
          await page.getByRole('button', { name: /^PRDs/ }).click();
          await expect(page.getByText('Blossom PRD pending_review').first()).toBeVisible();
          await expectReadable(page, `${path} PRDs (${colorScheme})`);
        }
      }

      const sidebar = new SidebarPage(page);
      await sidebar.clickModule('calendar');
      await new CalendarPage(page).waitForReady();
      await page.getByTestId('nav-item-calendar').hover();
      await expectReadable(page, `active sidebar item on hover (${colorScheme})`);
    });

    test(`E4: Releases and details panel dialogs use Blossom colors in ${colorScheme} mode`, async ({
      page,
      e2eApi,
      loginAsPersona,
    }) => {
      test.setTimeout(120_000);
      await page.emulateMedia({ colorScheme });
      await openApp(page, e2eApi, loginAsPersona, 'blossom');
      const releases = new PlanningReleasesPage(page);
      await releases.gotoReleases();
      await stopAnimations(page);
      const create = page.getByTestId('release-create');
      await expectAccentButton(page, create);

      await test.step('create dialog', async () => {
        await create.click();
        const dialog = page.getByTestId('release-form-modal');
        await expect(dialog).toHaveCSS('background-color', WHITE);
        const name = page.getByTestId('release-form-name');
        await expect(name).toHaveCSS('background-color', await tokenColor(page, '--bg-secondary'));
        for (const field of [name, page.getByTestId('release-form-description')]) {
          await field.focus();
          await expect(field).toHaveCSS('border-top-color', await tokenColor(page, '--accent-color'));
        }
        await expectReadable(page, `create release dialog (${colorScheme})`);
        await page.getByTestId('release-form-cancel').click();
      });

      const openAction = async (action: 'edit' | 'link' | 'delete') => {
        await page.getByTestId(`release-actions-${RELEASE_EPIC.id}`).click();
        await page.getByTestId(`release-action-${action}-${RELEASE_EPIC.id}`).click();
      };

      await test.step('edit dialog', async () => {
        await openAction('edit');
        await expect(page.getByTestId('release-form-status')).toBeVisible();
        await expect(page.getByTestId('release-form-modal')).toHaveCSS('background-color', WHITE);
        await expectReadable(page, `edit release dialog (${colorScheme})`);
        await page.getByTestId('release-form-cancel').click();
      });

      await test.step('link dialog', async () => {
        await openAction('link');
        await expect(page.getByTestId('release-link-modal')).toHaveCSS('background-color', WHITE);
        await page.getByTestId('release-link-search').fill('Related');
        await expect(page.getByTestId('release-link-item-4100')).toBeVisible();
        await expectReadable(page, `link items dialog (${colorScheme})`);
        await page.getByTestId('release-link-cancel').click();
      });

      await test.step('delete dialog', async () => {
        await openAction('delete');
        await expect(page.getByTestId('release-delete-modal')).toHaveCSS('background-color', WHITE);
        await expectReadable(page, `delete release dialog (${colorScheme})`);
        await page.getByTestId('release-delete-cancel').click();
      });

      // Releases loaded first, so DetailsPanel.css comes later in the document here.
      await test.step('details panel after Releases', async () => {
        await new SidebarPage(page).clickModule('calendar');
        await openLinkedCalendarItem(page);
        await expectReadable(page, `details panel (${colorScheme})`);

        const link = page.getByTestId('details-panel-link-button-btn');
        await expectAccentButton(page, link);
        await link.click();
        await expect(page.getByTestId('details-panel-modal-content')).toHaveCSS('background-color', WHITE);
        await expectAccentButton(page, page.getByTestId('details-panel-modal-btn-confirm'));
        await expectReadable(page, `confirm link dialog (${colorScheme})`);
        await page.getByTestId('details-panel-modal-btn-cancel').click();

        await page.getByTestId('details-panel-remove-link-to-this-release-epic-btn').click();
        await expect(page.getByTestId('details-panel-modal-content-2')).toHaveCSS('background-color', WHITE);
        await expectReadable(page, `confirm unlink dialog (${colorScheme})`);
      });
    });
  }

  test('E4: dialogs stay light when Calendar loads before Releases', async ({
    page,
    e2eApi,
    loginAsPersona,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await openApp(page, e2eApi, loginAsPersona, 'blossom');
    await new CalendarPage(page).goto();
    await openLinkedCalendarItem(page);
    await page.getByTestId('details-panel-link-button-btn').click();
    await expect(page.getByTestId('details-panel-modal-content')).toHaveCSS('background-color', WHITE);
    await page.getByTestId('details-panel-modal-btn-cancel').click();
    await page.getByTestId('details-panel-close-btn').click();

    await new SidebarPage(page).clickModule('planning');
    const releases = new PlanningReleasesPage(page);
    await releases.releasesTabButton().click();
    await releases.waitForReleasesWorkspace();
    await page.getByTestId('release-create').click();
    await expect(page.getByTestId('release-form-modal')).toHaveCSS('background-color', WHITE);
  });

  test('E4: related-item states keep the same colors in both operating system modes', async ({
    page,
    e2eApi,
    loginAsPersona,
  }) => {
    await openApp(page, e2eApi, loginAsPersona, 'blossom');
    await new CalendarPage(page).goto();
    await openLinkedCalendarItem(page);
    await stopAnimations(page);

    const stateColors = () =>
      page.locator('.related-item-state').evaluateAll((labels) =>
        labels.map((label) => {
          const { color, backgroundColor } = getComputedStyle(label);
          return { state: label.textContent?.trim(), color, backgroundColor };
        }),
      );
    await page.emulateMedia({ colorScheme: 'light' });
    const lightMode = await stateColors();
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(lightMode.map(({ state }) => state)).toEqual(RELATED_ITEM_STATES);
    expect(await stateColors()).toEqual(lightMode);
  });

  for (const { theme, dark } of [
    { theme: 'blossom', dark: false },
    { theme: 'amergis', dark: true },
  ]) {
    test(`E5: the Diagram canvas is ${dark ? 'dark' : 'light'} with ${theme}`, async ({
      page,
      e2eApi,
      loginAsPersona,
    }) => {
      await openApp(page, e2eApi, loginAsPersona, theme);
      await page.goto('/diagrams/new');
      const canvas = page.locator('.excalidraw.excalidraw-container').first();
      await expect(canvas).toBeVisible({ timeout: 30_000 });
      if (dark) await expect(canvas).toHaveClass(/theme--dark/);
      else await expect(canvas).not.toHaveClass(/theme--dark/);
    });
  }

  for (const theme of ['light', 'pearl', 'amergis', 'pink']) {
    test(`E6: ${theme} keeps the blue release button`, async ({ page, e2eApi, loginAsPersona }) => {
      await openApp(page, e2eApi, loginAsPersona, theme);
      await new PlanningReleasesPage(page).gotoReleases();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.getByTestId('release-create')).toHaveCSS('background-color', FIXED_BLUE);
    });
  }
});
