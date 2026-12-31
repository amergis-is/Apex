# Task list: Blossom theme (#377)

Spec: `spec/SPEC-blossom-theme.md`

Plan: `tasks/blossom-theme-plan.md`

---

## Task 1: Add the Blossom option and its colors

**Description:** Add `blossom` to `ThemeMode` and add its `THEME_OPTIONS` entry directly after Pearl, with the values in section 1 of the spec. Add the `[data-theme="blossom"]` block to `App.css` directly after the Pearl block, with the values in section 2. Add a theme test that reads `App.css` with `fs`, as `App.planning.test.tsx` does. Change the Classic count in the existing Profile test from 6 to 7 in this task, so that the suite stays green.

**Acceptance criteria:**
- [ ] Blossom follows Pearl in Classic, and the category counts are 7, 6 and 6
- [ ] The Blossom block defines the same set of properties as the Pearl block, including `color-scheme`, and defines no `--glow-*` variable
- [ ] Primary, secondary, muted, accent and error text have at least 4.5:1 on the primary, secondary and tertiary backgrounds. `--on-accent` on `--accent-color` has at least 4.5:1. Error and accent differ by at least 30 degrees of hue

**Maps to spec AC:** 1, 4, 5, 6, 7, 11, 13

**Verification:**
- [ ] `npx jest src/client/config/__tests__/themes.test.ts`
- [ ] `npx jest src/client/components/__tests__/ProfilePage.test.tsx`
- [ ] `npx tsc -p tsconfig.client.json --noEmit`

**Notes:**
- Calculate the hue difference around the color circle. The accent is near 336 degrees and the error color is near 13 degrees, so a plain subtraction gives a wrong result.
- Read the colors from the CSS text. Do not copy them into the test.

**Dependencies:** None

**Files likely touched:**
- `src/client/config/themes.ts`
- `src/client/App.css`
- `src/client/config/__tests__/themes.test.ts` (new)
- `src/client/components/__tests__/ProfilePage.test.tsx` (Classic count only)

**Estimated scope:** Medium (4 files)

---

## Task 2: Test selection and restore

**Description:** Extend the Profile and app shell tests for Blossom. Change the theme type of the `renderPage` helper to `ThemeMode`. Add a theme group to `useAppShell.test.ts`, which has no theme tests today. Use the existing fetch mock pattern, and remove `data-theme` from the document element after each theme test.

**Acceptance criteria:**
- [ ] A click on the Blossom card calls `onThemeChange` with `blossom`. When Blossom is active, its card has `aria-checked="true"` and Classic is the open category
- [ ] A stored value of `blossom` is restored and sets `data-theme`
- [ ] `setThemeMode('blossom')` updates `data-theme` and `localStorage`

**Maps to spec AC:** 1, 2, 3, 13

**Verification:**
- [ ] `npx jest src/client/components/__tests__/ProfilePage.test.tsx`
- [ ] `npx jest src/client/hooks/__tests__/useAppShell.test.ts`
- [ ] `npx tsc -p tsconfig.client.json --noEmit`

**Dependencies:** Task 1

**Files likely touched:**
- `src/client/components/__tests__/ProfilePage.test.tsx`
- `src/client/hooks/__tests__/useAppShell.test.ts`

**Estimated scope:** Small (2 files)

---

## Task 3: Confirm the light classification

**Description:** Add `blossom` to the light-theme cases in the server test, and add a logo case for it. Name Blossom in the comment above `isDarkFamilyTheme`. Do not change `DARK_FAMILY_THEMES`.

**Acceptance criteria:**
- [ ] `isDarkFamilyTheme('blossom')` returns false
- [ ] `/brand-lockup.svg` resolves to the default version for `blossom`
- [ ] The only change in `walkthroughAssets.ts` is the comment

**Maps to spec AC:** 9, 13

**Verification:**
- [ ] `npx jest src/server/__tests__/walkthroughAssets.test.ts`
- [ ] `npx jest src/client/components/__tests__/WalkthroughRenderer.test.tsx`
- [ ] `npx tsc -p tsconfig.server.json --noEmit`

**Dependencies:** Task 1

**Files likely touched:**
- `src/shared/walkthroughAssets.ts`
- `src/server/__tests__/walkthroughAssets.test.ts`

**Estimated scope:** Small (2 files)

---

## Checkpoint: Blossom can be selected (after Tasks 1-3)
- [ ] All focused Jest files pass
- [ ] Client and server type checks pass
- [ ] No existing test is removed or weakened. The only changed expectation is the Classic count

---

## Task 4: Correct the Releases button and dialogs

**Description:** Add the Blossom rules listed in the plan to the end of `ReleaseView.css`. They cover `.btn-create-release` and its hover, the `.modal-content` surface, dialog headings, form labels, form fields and field focus. Set colors only. Do not edit the shared rules or the `prefers-color-scheme` block.

**Acceptance criteria:**
- [ ] In Blossom, **Create release** is deep pink with white text, and its hover is a darker pink
- [ ] In Blossom, the create, edit, link and delete dialogs are light with readable text when the operating system uses dark mode
- [ ] A focused field shows an accent border in both operating-system modes

**Maps to spec AC:** 4, 8, 12

**Verification:**
- [ ] `npm run lint:theme-contrast`
- [ ] The diff has only added rules, and each selector starts with `[data-theme="blossom"]`
- [ ] Manual check: open each Releases dialog in Blossom with the operating system in dark mode (record it in Task 6)

**Dependencies:** Task 1

**Files likely touched:**
- `src/client/components/ReleaseView.css`

**Estimated scope:** Small (1 file)

---

## Task 5: Correct the details panel

**Description:** In `DetailsPanel.css`, add a `prefers-color-scheme: dark` block after the existing one. In it, use `[data-theme="blossom"]` rules to restore the light-mode background and text of all six related-item state groups (lines 605-637). Outside that block, set the hover of `.link-button` and `.modal-btn-confirm` to `var(--accent-hover)` in Blossom. Keep the `:hover:not(:disabled)` form.

**Acceptance criteria:**
- [ ] In Blossom, all six state groups show the same colors in light and dark operating-system modes
- [ ] In Blossom, the link and confirm buttons stay pink on hover
- [ ] The existing rules in the file do not change

**Maps to spec AC:** 4, 8, 12

**Verification:**
- [ ] `npm run lint:theme-contrast`
- [ ] Compare each restored value with its original light-mode rule
- [ ] Manual check: open a work item with related items in Blossom with the operating system in dark mode (record it in Task 6)

**Dependencies:** Task 1

**Files likely touched:**
- `src/client/components/DetailsPanel.css`

**Estimated scope:** Small (1 file)

---

## Checkpoint: Known defects corrected (after Tasks 4-5)
- [ ] `npm run lint:theme-contrast` passes
- [ ] Only `[data-theme="blossom"]` rules are added in component styles

---

## Task 6: Do the Blossom page check

**Description:** Start the app with `npm run dev`, select Blossom and do the check below. Do it once with the operating system in light mode and once in dark mode. The browser developer tools can emulate `prefers-color-scheme`. Correct a defect only if it breaks an acceptance criterion. Use a `[data-theme="blossom"]` rule in the same component file. If the corrections need more than five files, stop and report.

**Acceptance criteria:**
- [ ] Home, Calendar, Interview, My Work, Planning and Profile have no unreadable text or leftover dark surfaces in either mode
- [ ] Blossom applies at once, stays after a reload and can be selected with the keyboard only
- [ ] The Diagram canvas opens in light mode, and a walkthrough shows the default Apex logo

**Maps to spec AC:** 1, 2, 3, 4, 8, 9, 10

**Page check:**
- [ ] Home: chat, code blocks and thread list
- [ ] Calendar: events, tags, filters, and the details panel with related items and its link and unlink dialogs
- [ ] Interview: dashboard, PRD review and a document with a Mermaid diagram
- [ ] My Work: lists and View Context
- [ ] Planning: Roadmap, Releases, and the create, edit, link and delete dialogs
- [ ] Planning, then Calendar: open a details panel dialog after Releases has loaded, because both files style `.modal-content`
- [ ] Profile: preview, chips, label, description, selected mark and error text
- [ ] Accent text on pink tints: selected items, active filters and drag states
- [ ] One Diagram, and one walkthrough with the Apex logo
- [ ] Take screenshots in both modes, including the state labels and the picker card

**Verification:**
- [ ] The page check list is complete, or the PR states which items did not run and why
- [ ] If a palette value changes: `npx jest src/client/config/__tests__/themes.test.ts`
- [ ] If a component style changes: `npm run lint:theme-contrast`

**Dependencies:** Tasks 1-5

**Files likely touched:**
- None, or component `.css` files with a defect (maximum five)

**Estimated scope:** Small to Medium

---

## Task 7: Check the other themes and prepare the PR

**Description:** Compare Light, Pearl, Amergis and Pink with the main branch on the same pages. Confirm in the diff that no value or shared rule for another theme changed. Run all focused checks one last time and write the PR description.

**Acceptance criteria:**
- [ ] Light, Pearl, Amergis and Pink look the same as on main, and Amergis is the theme when nothing is stored
- [ ] All focused checks pass
- [ ] The PR links #377, includes the screenshots, and lists the checks that did not run and why

**Maps to spec AC:** 12, 13

**Verification:**
- [ ] `npx tsc -p tsconfig.client.json --noEmit`
- [ ] `npx tsc -p tsconfig.server.json --noEmit`
- [ ] `npx jest src/client/config/__tests__/themes.test.ts`
- [ ] `npx jest src/client/components/__tests__/ProfilePage.test.tsx`
- [ ] `npx jest src/client/hooks/__tests__/useAppShell.test.ts`
- [ ] `npx jest src/server/__tests__/walkthroughAssets.test.ts`
- [ ] `npx jest src/client/components/__tests__/WalkthroughRenderer.test.tsx`
- [ ] `npm run lint:theme-contrast`
- [ ] Manual check: compare the four themes with main

**Dependencies:** Tasks 1-6

**Files likely touched:**
- None (verification only)

**Estimated scope:** XS

---

## Checkpoint: Complete
- [ ] Spec acceptance criteria 1-13 have evidence from a test or the page check
- [ ] The PR notes the low-contrast state labels and the faint picker chips for the reviewer
- [ ] Ready for code review
