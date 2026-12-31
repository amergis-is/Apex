# Spec Delta: Blossom theme (white and pink) in Profile settings — V1

Status: proposed

## Filed issues

- Primary: [#377 — Add a white and pink "Blossom" theme to Profile settings](https://github.com/amergis-is/Apex/issues/377)
- Child issues: none

## Original behavior (shipped baseline)

No original spec exists for themes. The other files in `spec/` cover Playbooks, removal of an ingest step and a template banner. None of them apply. The shipped code is the baseline:

- [src/client/config/themes.ts](../src/client/config/themes.ts): the `ThemeMode` type, `THEME_CATEGORIES` and `THEME_OPTIONS`. There are 18 themes, six in each of Classic, Atmosphere and Neon.
- [src/client/App.css](../src/client/App.css): the color variables. `:root` holds the Light values. Each other theme has a `[data-theme]` block. Pearl is the closest light theme.
- [src/client/components/ProfilePage.tsx](../src/client/components/ProfilePage.tsx): the picker. It renders its cards from the theme config.
- [src/client/hooks/useAppShell.ts](../src/client/hooks/useAppShell.ts): saves the choice in `localStorage` under the key `theme` and sets `data-theme` on the document element. The fallback is `amergis`.
- [src/shared/walkthroughAssets.ts](../src/shared/walkthroughAssets.ts): `isDarkFamilyTheme` uses a list of dark themes. A theme that is not in the list is light. Walkthrough logos and the Diagram canvas use this function.
- [.cursor/rules/ui-design-standards.mdc](../.cursor/rules/ui-design-standards.mdc): use color tokens, and do not use JavaScript theme checks.

## Objective

Let any Apex user select a light theme with white surfaces and clear pink contrast in Profile > Theme.

**User:** any signed-in Apex user.

**Success:** the user selects Blossom, the app changes at once, the choice stays after a reload, and all text is readable.

## Changed behavior

### 1. Theme option

Add one entry to `THEME_OPTIONS`, directly after Pearl, and add `blossom` to `ThemeMode`.

| Field | Value |
| --- | --- |
| value | `blossom` |
| label | Blossom |
| description | White and soft pink |
| category | `classic` |
| preview | `linear-gradient(135deg, #FFFFFF 0%, #FCE4EC 100%)` |
| accents | `#FFFFFF`, `#FCE4EC`, `#C2185B` |

### 2. Color variables

Add a `[data-theme="blossom"]` block to `App.css`, directly after the Pearl block. It must define the same variables as the Pearl block. The glow and Work Board status variables come from `:root`, as they do for Pearl.

| Variables | Proposed value |
| --- | --- |
| `color-scheme` | `light` |
| `--brand-primary`, `--brand-primary-light` | `#C2185B`, `#E05A8D` |
| `--brand-navy`, `--brand-surface-dark` | `#2B1620` |
| `--brand-surface`, `--brand-text-inverse` | `#FCE4EC`, `#FFF5F9` |
| `--bg-primary`, `--bg-page` | `#FFFFFF` |
| `--bg-secondary`, `--bg-tertiary` | `#FFF0F5`, `#FCE4EC` |
| `--text-primary`, `--text-secondary`, `--text-muted` | `#2B1620`, `#5C3A4A`, `#7A5566` |
| `--border-color`, `--border-color-light` | `#F3C6D6`, `#F8DCE6` |
| `--accent-color`, `--accent-teal` | `#C2185B` |
| `--accent-hover`, `--accent-teal-hover` | `#9C1449` |
| `--scrollbar-thumb`, `--scrollbar-thumb-hover` | Same formulas as Pearl |
| `--success-color`, `--success-hover` | `#166534`, `#14532D` |
| `--on-accent`, `--on-success` | `#FFFFFF` |
| `--error-color` | `#B93815` |
| `--warning-color`, `--warning-text` | `#F59E0B`, `#92400E` |
| `--status-mix` | `14%` |
| `--shadow-sm`, `--shadow-md` | `rgba(43, 22, 32, 0.08)`, `rgba(43, 22, 32, 0.14)` |
| `--calendar-bg`, `--calendar-event-bg` | `#FFF0F5`, `#FCE4EC` |
| `--calendar-event-border`, `--calendar-event-text` | `#C2185B`, `#9C1449` |

Calculated contrast ratios (WCAG formula). The automated test is the final check:

| Text color | On primary | On secondary | On tertiary |
| --- | --- | --- | --- |
| Primary text | 17.0 | 15.4 | 14.1 |
| Secondary text | 9.7 | 8.8 | 8.1 |
| Muted text | 6.3 | 5.7 | 5.3 |
| Accent | 5.9 | 5.3 | 4.9 |
| Error | 5.8 | 5.2 | 4.8 |
| Success | 7.1 | 6.5 | 5.9 |

White text on the accent color has a ratio of 5.9.

Blossom does not reuse Pearl's error color `#d32f2f`. That red is only about 24 degrees of hue from the accent, and its ratio on the tertiary background is about 4.1. The brick red `#B93815` is about 36 degrees from the accent.

The implementer can change a shade if all acceptance criteria still pass. If accent text on a pink tint is hard to read, darken the accent toward `#AD1457`.

### 3. Corrections for fixed colors, in Blossom only

Some shared styles do not use the color tokens. They would break the acceptance criteria for Blossom:

| Place | Current behavior in every theme | Behavior in Blossom |
| --- | --- | --- |
| `.btn-create-release` in `src/client/components/ReleaseView.css` | The button is fixed blue `#0078d4` | The button uses the accent and on-accent tokens, with the accent hover token |
| Dialog and form rules in the `prefers-color-scheme: dark` block of `ReleaseView.css` | Dialogs and fields become dark when the operating system uses dark mode | Dialogs and fields use the Blossom surface, text and border tokens |
| Related-item state rules in the `prefers-color-scheme: dark` block of `src/client/components/DetailsPanel.css` | State labels use pale text for dark surfaces when the operating system uses dark mode | State labels keep their normal light-mode colors |

Write these corrections as CSS rules with the `[data-theme="blossom"]` selector in the same files. Correct any similar defect that the page check finds in the same way.

## Unchanged behavior

- All 18 existing themes, including the Neon theme Pink, keep their colors, labels and order.
- Amergis stays the default theme.
- The browser storage key, the fallback and the `data-theme` attribute do not change.
- The picker layout, roles and keyboard behavior do not change.
- `isDarkFamilyTheme` needs no new entry, because Blossom is light. Only its comment must name Blossom.
- Colors with a fixed meaning, such as work item types, tags and progress states, stay as they are if they are readable.
- The Login page keeps its dark brand panel, as it does for Light and Pearl.
- A walkthrough logo that is already on screen updates at the next step, not at the moment of a theme change. This applies to all themes today.

## Scope

| Area | Files |
| --- | --- |
| Theme config | `src/client/config/themes.ts` |
| Color variables | `src/client/App.css` |
| Blossom corrections | `src/client/components/ReleaseView.css`, `src/client/components/DetailsPanel.css`, and other component styles only if the page check finds a defect |
| Comment only | `src/shared/walkthroughAssets.ts` |
| Tests | `src/client/config/__tests__/themes.test.ts` (new), `src/client/components/__tests__/ProfilePage.test.tsx`, `src/client/hooks/__tests__/useAppShell.test.ts`, `src/server/__tests__/walkthroughAssets.test.ts` |

## Exclusions

- No change to the existing Pink theme or any other theme.
- No change to the default theme.
- No change to how or where Apex saves the choice, and no sync across devices.
- No color picker, new category, feature flag or permission.
- No glow effects.
- No redesign of the Profile page or other screens.
- No server, API or database change.

## Assumptions

1. The name Blossom prevents confusion with the Neon theme Pink.
2. Classic is the correct category, because it holds the other light themes.
3. All users get the theme when it is released.
4. The corrections in section 3 apply only to Blossom, because issue #377 excludes changes to other themes.
5. The changelog entry follows the normal release process and is not part of this change.

Approval of this spec confirms these assumptions.

## Tech stack

React 18, TypeScript, CSS custom properties and Jest. No new dependencies.

## Commands (focused checks)

- `npx tsc -p tsconfig.client.json --noEmit`
- `npx tsc -p tsconfig.server.json --noEmit`
- `npx jest src/client/config/__tests__/themes.test.ts`
- `npx jest src/client/components/__tests__/ProfilePage.test.tsx`
- `npx jest src/client/hooks/__tests__/useAppShell.test.ts`
- `npx jest src/server/__tests__/walkthroughAssets.test.ts`
- `npx jest src/client/components/__tests__/WalkthroughRenderer.test.tsx`
- `npm run dev` for the page check

PR CI runs the full lint, build and test suites.

## Code style

Follow the existing entries in `themes.ts` and the blocks in `App.css`. Example of a Blossom correction:

    [data-theme="blossom"] .btn-create-release {
      background-color: var(--accent-color);
      color: var(--on-accent);
    }

## Test strategy

| Level | Coverage |
| --- | --- |
| Theme config and CSS (new file) | Blossom is in Classic. The category counts are 7, 6 and 6. The Blossom block defines the same variables as the Pearl block. The test reads `App.css` as text, as `App.planning.test.tsx` does, and calculates the contrast ratios and the hue difference between error and accent. |
| Profile page | The Classic count changes from 6 to 7. A click on Blossom calls `onThemeChange` with `blossom`. When Blossom is the active theme, its card is marked as selected in Classic. Widen the theme type of the `renderPage` helper. |
| App shell | A stored value of `blossom` is restored and sets `data-theme`. `setThemeMode('blossom')` updates `data-theme` and `localStorage`. |
| Light or dark classification | `isDarkFamilyTheme('blossom')` returns false. The Apex logo resolves to the default version. |
| Regression | Existing theme tests pass. Only the Classic count changes. |
| Page check (manual) | Open Home, Calendar, Interview, My Work, Planning and Profile in Blossom. Include the Releases dialogs and the work item details panel. Do the check with the operating system in light mode and in dark mode. Open a Diagram and a walkthrough with the Apex logo. Select Blossom with the keyboard only. Then compare Light, Pearl, Amergis and Pink with the main branch. |

Jest does not load real CSS, so it cannot find a dark surface on a page. The manual page check covers that. The Profile end-to-end theme test is skipped today and stays skipped.

## Boundaries

- **Always:** use color tokens; run the focused checks before the pull request; put screenshots of the page check in the pull request.
- **Ask first:** change a shared style in a way that affects another theme; change the label, value or category; add a dependency.
- **Never:** add a JavaScript theme check for colors; change the values of another theme; remove or weaken an existing test.

## Acceptance criteria

1. Profile > Theme > Classic shows Blossom with a white and pink preview, a label, a short description and color chips. Classic has seven themes. Atmosphere and Neon have six each.
2. When a user selects Blossom, the app changes to it at once, without a page reload.
3. After a reload in the same browser, Blossom is active and is marked as selected in Classic.
4. The main page background is white and secondary surfaces are pale pink. Primary buttons, links and selected states that use the accent are deep pink. The **Create release** button in Planning is also deep pink.
5. Primary, secondary and muted text have a contrast ratio of at least 4.5:1 on the primary, secondary and tertiary backgrounds.
6. Text on accent-colored buttons has a contrast ratio of at least 4.5:1. Accent-colored text has at least 4.5:1 on the primary, secondary and tertiary backgrounds.
7. The error color differs from the accent by at least 30 degrees of hue. It has a contrast ratio of at least 4.5:1 on the primary, secondary and tertiary backgrounds.
8. Home, Calendar, Interview, My Work, Planning and Profile have no unreadable text or leftover dark surfaces in Blossom. This is true when the operating system uses light mode and when it uses dark mode.
9. Walkthrough logos use the default version for light backgrounds, and the Diagram canvas opens in light mode.
10. A user can reach and select Blossom with the keyboard, in the same way as the other themes.
11. The Blossom block defines every variable that the Pearl block defines, and it adds no glow.
12. The existing Pink theme and all other themes look and work as before. Amergis is still the default.
13. Automated tests cover the new option, its selection, its restore after a reload, its contrast ratios and its light classification. Existing theme tests pass.

## Out of scope (deferred)

- Correct the fixed blue button and the operating-system dark mode dialogs for all themes. Light and Pearl have the same defects, but issue #377 excludes changes to other themes.
- Update a visible walkthrough logo at the moment of a theme change.
- Enable the skipped Profile end-to-end theme test.

## Open questions

None.
