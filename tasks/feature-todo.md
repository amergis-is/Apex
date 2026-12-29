# Task list: Teal classic UI theme

Source spec: `spec/SPEC-teal-classic-theme.md`  
Plan: `tasks/feature-plan.md`  
Issue: [#358](https://github.com/amergis-is/Apex/issues/358)

---

## Task 1: Register Teal in theme catalog

**Description:** Extend the client theme type and catalog so Teal is a first-class `ThemeMode` and appears in Profile → Theme → Classic immediately after Ocean. `THEME_CYCLE` and `isThemeMode` update automatically from `THEME_OPTIONS`.

**Acceptance criteria:**
- [ ] `ThemeMode` includes `'teal'`
- [ ] `THEME_OPTIONS` contains Teal with `category: 'classic'`, `label: 'Teal'`, `description: 'Deep sea teal'`, positioned directly after Ocean
- [ ] `preview` gradient and `accents` tuple reflect finalized Teal surface/accent hex (align with Task 2)

**Verification:**
- [ ] `npm run build` succeeds
- [ ] TypeScript accepts `'teal'` wherever `ThemeMode` is used

**Dependencies:** None

**Files likely touched:**
- `src/client/config/themes.ts`

**Maps to spec AC:** 1 (selection catalog), 6 (catalog tests indirectly)

**Estimated scope:** Small (1 file)

---

## Task 2: Add `[data-theme="teal"]` CSS token block

**Description:** Add a Teal theme block in `App.css` by copying the property list from `[data-theme="ocean"]` and darkening surface/brand tokens so page and secondary backgrounds are observably darker than Ocean while keeping a coherent teal accent family. Set `color-scheme: dark`. Ensure `--on-accent` and `--on-success` meet WCAG 2.1 AA (4.5:1) on `--accent-color` and success fills.

**Acceptance criteria:**
- [ ] `[data-theme="teal"]` defines the same custom properties as Ocean (no missing tokens)
- [ ] `--bg-primary`, `--bg-secondary`, `--bg-page` (and related surfaces) are darker than Ocean’s `#0A1F1C` / `#0F2E2A` ladder
- [ ] Ocean block is unchanged
- [ ] No `--glow-*` properties on Teal

**Verification:**
- [ ] `npm run lint:theme-contrast` passes
- [ ] `npm run lint:check` passes
- [ ] Manual: Profile → Teal; header/cards/inputs use teal-tinted chrome (no wrong-theme fallback)
- [ ] Manual: compare Teal vs Ocean side-by-side for depth

**Dependencies:** Task 1 (catalog `preview`/`accents` should match this block’s hex)

**Files likely touched:**
- `src/client/App.css`
- `src/client/config/themes.ts` (preview/accents sync only, if not done in Task 1)

**Maps to spec AC:** 2 (chrome), 3 (darker than Ocean), 4 (accessibility), 6 (`lint:theme-contrast`)

**Estimated scope:** Medium (1–2 files)

---

## Task 3: Add Teal to dark-family walkthrough set

**Description:** Include `'teal'` in `DARK_FAMILY_THEMES` so `isDarkFamilyTheme('teal')` is true and curated walkthrough images resolve to inverse variants, consistent with Ocean.

**Acceptance criteria:**
- [ ] `'teal'` is in `DARK_FAMILY_THEMES`
- [ ] No other walkthrough registry changes

**Verification:**
- [ ] `npm test -- src/server/__tests__/walkthroughAssets.test.ts` passes after Task 4 updates

**Dependencies:** None (can parallelize with Task 1–2)

**Files likely touched:**
- `src/shared/walkthroughAssets.ts`

**Maps to spec AC:** 5 (assets)

**Estimated scope:** XS (1 file, 1 line)

---

## Task 4: Update theme enumeration unit tests

**Description:** Adjust tests that hard-code Classic theme counts or dark-family theme lists. Do not weaken assertions to force green.

**Acceptance criteria:**
- [ ] `ProfilePage.test.tsx`: Classic category shows **7** `profile-theme-option-*` chips (not 6)
- [ ] `ProfilePage.test.tsx`: `profile-theme-option-teal` present when Classic category is selected
- [ ] `walkthroughAssets.test.ts`: `'teal'` in `isDarkFamilyTheme` `it.each` list
- [ ] Optional: `resolveThemedImageUrl` returns inverse URL for `'teal'` (mirror existing ocean/midnight cases)
- [ ] Grep for other hard-coded classic counts; update if found

**Verification:**
- [ ] `npm test -- src/client/components/__tests__/ProfilePage.test.tsx src/server/__tests__/walkthroughAssets.test.ts`
- [ ] Full `npm test` passes

**Dependencies:** Tasks 1, 3 (tests encode real catalog and dark-family membership)

**Files likely touched:**
- `src/client/components/__tests__/ProfilePage.test.tsx`
- `src/server/__tests__/walkthroughAssets.test.ts`

**Maps to spec AC:** 6 (CI unit tests)

**Estimated scope:** Small (2 files)

---

## Task 5: Final CI gate and manual sign-off

**Description:** Run the repository’s standard checks and complete manual checks from the spec testing strategy.

**Acceptance criteria:**
- [ ] `npm run lint:check` passes (ESLint, theme contrast, codemap)
- [ ] `npm run test` passes
- [ ] `npm run build` passes
- [ ] Manual: select Teal, full page reload — theme persists (`localStorage.theme` === `teal`, `data-theme="teal"`)
- [ ] Manual: walkthrough or UI using brand lockup shows inverse asset on Teal (spot-check)
- [ ] PR notes include measured `--on-accent` on `--accent-color` ratio if no automated per-theme WCAG test exists

**Verification:**
- [ ] All commands in spec **Commands** table for PR scope
- [ ] All six spec **Success criteria** checkboxes satisfied

**Dependencies:** Tasks 1–4

**Files likely touched:** None (verification only)

**Maps to spec AC:** 1–6

**Estimated scope:** Small

---

## Checkpoint: After Tasks 1–3

- [ ] `npm run build` succeeds
- [ ] Dev manual: Teal selectable; `data-theme` applied
- [ ] Ocean theme tokens untouched (git diff scoped to Teal additions)

## Checkpoint: After Task 4

- [ ] `npm test` green
- [ ] Classic count assertion is **7**

## Checkpoint: After Task 5

- [ ] `npm run lint:check` green
- [ ] Ready for delivery to open PR for #358

---

## Automated QA (out of band)

A separate automated QA step owns additional test planning (e.g. expanded E2E). This task list does not duplicate that work.
