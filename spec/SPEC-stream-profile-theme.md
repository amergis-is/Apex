# Spec: Stream profile theme — V1

Status: proposed

## Linked work

- GitHub [#355 — Add Stream theme to user profile theme picker](https://github.com/amergis-is/Apex/issues/355)

## Recorded decisions

| Topic | Decision |
|-------|----------|
| `THEME_OPTIONS` order | Insert **stream** after **ocean**, before **pearl** (Classic dark group; cycle and Profile Classic list follow array order). |
| Picker description | **Near-black green accent** |
| Changelog | Full **update-changelog** flow: prepend version entry in `public/CHANGELOG.json` and add `migrations/<timestamp>_sync-changelog-version-<version>.sql` per `.cursor/skills/update-changelog/SKILL.md`. |

## Objective

Give signed-in users a new **Classic** theme named **Stream**: dark near-black surfaces with green accent `#1DB954`. Users select it under **Profile → Theme → Classic**. The app persists the choice with the existing client mechanism and includes Stream in the global theme cycle.

**Success:** Stream is a first-class theme alongside existing Classic options, with readable contrast on core pages and correct walkthrough dark-family behavior.

## Scope

1. **`src/client/config/themes.ts`**
   - Add `'stream'` to `ThemeMode`.
   - Insert a `ThemeOption` **after `ocean` and before `pearl`** with `category: 'classic'`, label **Stream**, description **Near-black green accent**, preview gradient and `accents` using near-black surfaces and `#1DB954`.
   - `THEME_CYCLE`, `isThemeMode`, and `getThemesByCategory('classic')` pick up Stream when registered.

2. **`src/client/App.css`**
   - Add `[data-theme="stream"]` with `color-scheme: dark` and CSS custom properties aligned with other Classic dark themes (same token names as `[data-theme="dark"]` / `[data-theme="ocean"]`).
   - Set accent-related tokens to `#1DB954` (and appropriate hover variants).
   - Set backgrounds to near-black surfaces per issue #355.
   - Set `--on-accent` and `--on-success` for contrast on accent fills (same pattern as other bright-accent dark themes; satisfies `lint:theme-contrast`).

3. **`src/shared/walkthroughAssets.ts`**
   - Add `'stream'` to `DARK_FAMILY_THEMES`.

4. **Tests**
   - Update `src/client/components/__tests__/ProfilePage.test.tsx`: Classic option count **7**; assert `profile-theme-option-stream` where appropriate.
   - Update `src/server/__tests__/walkthroughAssets.test.ts` to include `'stream'` in dark-family cases.
   - Fix any other unit tests that hard-code theme counts or lists if they fail.

5. **Release notes**
   - Run **update-changelog** for a user-facing **feature** entry describing Stream in the profile picker.
   - Prepend new version in `public/CHANGELOG.json`.
   - Add changelog version sync migration for deployment / What's New.

## Exclusions

- No backend API, database schema for theme preference, or profile service changes (changelog version sync migration only).
- No RBAC, feature flags, or new theme categories.
- No third-party brand names in UI copy.
- No repo-wide theme refactor unless required to fix a Stream-specific regression.
- No new Playwright suite unless existing tests are insufficient.

## Assumptions

1. Stream is **Classic** only; theme id is **`stream`**.
2. Persistence remains in `useAppShell`: `data-theme` on `document.documentElement` and `localStorage` key `theme`.
3. Header theme cycle uses `THEME_CYCLE`; Stream appears once, between **ocean** and **pearl** in full-cycle order.
4. Walkthrough logo inversion treats Stream as dark-family via `isDarkFamilyTheme`.
5. `App.css` token block depth matches peer Classic dark themes (e.g. `ocean`).

## Technical context (reference)

| Area | Path |
|------|------|
| Registry | `src/client/config/themes.ts` |
| Tokens | `src/client/App.css` |
| Walkthrough dark family | `src/shared/walkthroughAssets.ts` |
| Persistence & cycle | `src/client/hooks/useAppShell.ts` |
| Profile UI | `src/client/components/ProfilePage.tsx` |
| Profile tests | `src/client/components/__tests__/ProfilePage.test.tsx` |
| Walkthrough tests | `src/server/__tests__/walkthroughAssets.test.ts` |
| Contrast CI | `scripts/ci/check-theme-contrast.mjs` |
| Changelog procedure | `.cursor/skills/update-changelog/SKILL.md` |

No prior `spec/SPEC-*` for themes; convention is `spec/SPEC-<feature-or-change>.md`.

## Commands

| Action | Command |
|--------|---------|
| Install | `npm ci` |
| Dev | `npm run dev` |
| Build | `npm run build` |
| Unit tests | `npm test` |
| Profile tests | `npm test -- --testPathPattern=ProfilePage` |
| Walkthrough asset tests | `npm test -- --testPathPattern=walkthroughAssets` |
| Lint | `npm run lint:check` |

## Project structure (touch list)

```
src/client/config/themes.ts
src/client/App.css
src/shared/walkthroughAssets.ts
src/client/components/__tests__/ProfilePage.test.tsx
src/server/__tests__/walkthroughAssets.test.ts
public/CHANGELOG.json
migrations/<timestamp>_sync-changelog-version-<version>.sql
```

## Code style

Match existing `ThemeOption` entries and `[data-theme]` blocks. Example registry entry:

```typescript
{
  value: 'stream',
  label: 'Stream',
  description: 'Near-black green accent',
  category: 'classic',
  preview: 'linear-gradient(135deg, #050506 0%, #121212 100%)',
  accents: ['#050506', '#18181B', '#1DB954'],
}
```

## Testing strategy

| Level | What |
|-------|------|
| Unit | Jest: Profile Classic count **7**, select Stream; walkthrough dark-family includes `stream`. |
| CI | `npm run lint:check` (includes `lint:theme-contrast`). |
| Manual | Profile select + reload persistence; header cycle through Stream; Profile and Agent Home readable on Stream. |

Run `npm test` and `npm run lint:check` before PR.

## Boundaries

- **Always:** Use existing client theme mechanism; run tests and lint; complete changelog + migration per update-changelog.
- **Ask first:** Reorder unrelated themes or change global default theme.
- **Never:** Feature flags, server-stored theme preference, third-party brand names in UI.

## Acceptance criteria

1. Stream appears under **Profile → Theme → Classic** (e.g. `profile-theme-option-stream`); selection updates `aria-checked` and theme state.
2. After reload, `localStorage.theme === 'stream'` and `data-theme="stream"` on `document.documentElement`.
3. Header theme cycle includes Stream once, in order **… ocean → stream → pearl …** per `THEME_OPTIONS`.
4. **Profile** and **Agent Home** have readable contrast on Stream; accent controls pass contrast lint expectations.
5. `isDarkFamilyTheme('stream')` is true; walkthrough asset unit tests pass.
6. `npm test` and `npm run lint:check` pass.
7. `public/CHANGELOG.json` and changelog version sync migration document Stream for release / What's New.

## Out of scope (deferred)

- Cross-device theme sync on server.
- Per-project default theme.
- Full-route visual regression for Stream.
- Renaming or recategorizing existing themes.