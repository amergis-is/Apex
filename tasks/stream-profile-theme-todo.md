# Task list: Stream profile theme — [#355](https://github.com/amergis-is/Apex/issues/355)

Source spec: `spec/SPEC-stream-profile-theme.md`

---

## Task 1: Register Stream in theme registry

**Description:** Extend the client theme registry so `stream` is a first-class `ThemeMode` and Classic option between Ocean and Pearl. `THEME_CYCLE`, `isThemeMode`, and `getThemesByCategory('classic')` must include Stream without further wiring.

**Acceptance criteria:**
- [ ] `ThemeMode` includes `'stream'`
- [ ] `THEME_OPTIONS` contains Stream entry after `ocean`, before `pearl`, with label **Stream**, description **Near-black green accent**, `category: 'classic'`, preview and accents per spec
- [ ] `THEME_CYCLE` lists `stream` immediately after `ocean` and before `pearl`

**Verification:**
- [ ] Typecheck via `npm run build` or project typecheck if separate
- [ ] Manual: import `THEME_OPTIONS` / `THEME_CYCLE` in a quick sanity check or rely on tests in Task 4

**Dependencies:** None

**Files likely touched:**
- `src/client/config/themes.ts`

**Maps to AC:** 1, 2, 3

**Estimated scope:** Small (1 file)

---

## Task 2: Add Stream CSS theme tokens

**Description:** Add `[data-theme="stream"]` to `App.css` between the `ocean` and `pearl` blocks. Use `color-scheme: dark`, near-black surfaces, accent `#1DB954`, and contrast-safe `--on-accent` / `--on-success` matching peer dark Classic themes.

**Acceptance criteria:**
- [ ] Block placement: after `[data-theme="ocean"]`, before `[data-theme="pearl"]`
- [ ] Token set matches depth of `dark` / `ocean` (bg, text, border, accent, success, calendar, shadows as peers use)
- [ ] Accent-related tokens use `#1DB954` and a readable hover variant

**Verification:**
- [ ] `npm run lint:check` passes (includes theme contrast)
- [ ] Manual: `document.documentElement.setAttribute('data-theme', 'stream')` on Profile and `/home`; confirm readable text and accent controls

**Dependencies:** Task 1 (optional for CSS-only edit; registry needed for end-to-end)

**Files likely touched:**
- `src/client/App.css`

**Maps to AC:** 4, 6

**Estimated scope:** Small (1 file)

---

## Task 3: Classify Stream as walkthrough dark-family

**Description:** Add `'stream'` to `DARK_FAMILY_THEMES` so curated walkthrough logos use the inverse variant on Stream.

**Acceptance criteria:**
- [ ] `isDarkFamilyTheme('stream')` returns `true`
- [ ] `light` and `pearl` remain light-family

**Verification:**
- [ ] Covered by Task 5 unit tests

**Dependencies:** None (can parallelize with Task 1–2)

**Files likely touched:**
- `src/shared/walkthroughAssets.ts`

**Maps to AC:** 5

**Estimated scope:** XS (1 file, 1 line)

---

## Checkpoint: After Tasks 1–3

- [ ] `npm run lint:check` passes
- [ ] Dev smoke: select Stream in Profile if registry + CSS are in place

---

## Task 4: Update Profile page theme tests

**Description:** Adjust Profile theme section tests for seven Classic options and explicit Stream presence/selection behavior.

**Acceptance criteria:**
- [ ] With Classic category selected, `screen.getAllByTestId(/profile-theme-option-/)` length is **7** (was 6)
- [ ] `profile-theme-option-stream` is in the document under Classic filter
- [ ] Clicking `profile-theme-option-stream` calls `onThemeChange` with `'stream'` (add or extend test)
- [ ] Existing category-filter tests (atmosphere/neon still show 6 options each) remain valid

**Verification:**
- [ ] `npm test -- --testPathPattern=ProfilePage`

**Dependencies:** Task 1

**Files likely touched:**
- `src/client/components/__tests__/ProfilePage.test.tsx`

**Maps to AC:** 1, 6

**Estimated scope:** Small (1 file)

---

## Task 5: Update walkthrough asset tests

**Description:** Include `'stream'` in dark-family `it.each` lists and optionally add `resolveThemedImageUrl` case for Stream inverse logo.

**Acceptance criteria:**
- [ ] `'stream'` appears in dark-family `isDarkFamilyTheme` parameterized cases
- [ ] `npm test -- --testPathPattern=walkthroughAssets` passes

**Verification:**
- [ ] `npm test -- --testPathPattern=walkthroughAssets`

**Dependencies:** Task 3

**Files likely touched:**
- `src/server/__tests__/walkthroughAssets.test.ts`

**Maps to AC:** 5, 6

**Estimated scope:** XS (1 file)

---

## Task 6: Full test suite and stray assertion fixes

**Description:** Run the full unit test suite. Fix any tests that hard-code theme counts or `ThemeMode` exhaustiveness if they fail after Stream is added.

**Acceptance criteria:**
- [ ] `npm test` exits 0
- [ ] No spec exclusions: only fix failures tied to theme list/count changes

**Verification:**
- [ ] `npm test`
- [ ] `npm run lint:check`

**Dependencies:** Tasks 1–5

**Files likely touched:**
- Only if failures occur (grep `THEME_OPTIONS`, `profile-theme-option`, theme counts)

**Maps to AC:** 6

**Estimated scope:** Small (0–N files)

---

## Checkpoint: After Tasks 4–6

- [ ] `npm test` and `npm run lint:check` pass
- [ ] `npm run build` succeeds
- [ ] Manual: Profile select Stream → reload → `localStorage.theme === 'stream'` and `data-theme="stream"`
- [ ] Manual: Header theme cycle shows ocean → stream → pearl once each lap

---

## Task 7: Changelog and deployment version sync

**Description:** Follow `.cursor/skills/update-changelog/SKILL.md`: prepend a **feature** entry for Stream in the profile theme picker, minor semver bump, and add changelog version sync migration.

**Acceptance criteria:**
- [ ] New entry at `[0]` in `public/CHANGELOG.json` with user-facing feature description (no third-party brand names)
- [ ] Migration file created via `node scripts/next-migration-timestamp.mjs sync-changelog-version-<new-version-dashes>` upserting `current_changelog_version`
- [ ] JSON version matches migration SQL version

**Verification:**
- [ ] Review CHANGELOG entry text
- [ ] Migration SQL matches pattern in `migrations/20261217153000_sync-changelog-version-1-45-0.sql`
- [ ] Down migration sets previous version (`1.45.0` if bumping to `1.46.0`)

**Dependencies:** Tasks 1–6 (changelog describes shipped feature)

**Files likely touched:**
- `public/CHANGELOG.json`
- `migrations/<timestamp>_sync-changelog-version-<version>.sql`

**Maps to AC:** 7

**Estimated scope:** Small (2 files)

---

## Checkpoint: Complete

- [ ] All seven spec acceptance criteria satisfied
- [ ] Touch list matches PR: `themes.ts`, `App.css`, `walkthroughAssets.ts`, two test files, CHANGELOG, one migration
- [ ] Ready for PR review against [#355](https://github.com/amergis-is/Apex/issues/355)