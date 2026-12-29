# Implementation Plan: Stream profile theme (Classic)

Source spec: `spec/SPEC-stream-profile-theme.md`

Linked work: GitHub [#355 — Add Stream theme to user profile theme picker](https://github.com/amergis-is/Apex/issues/355)

## Overview

Add a new **Classic** theme **Stream** (`stream`): near-black surfaces with green accent `#1DB954`. Signed-in users select it under **Profile → Theme → Classic**. Persistence uses the existing client path (`useAppShell`: `localStorage` key `theme`, `data-theme` on `document.documentElement`). The header theme cycle includes Stream once, ordered **… ocean → stream → pearl …** per `THEME_OPTIONS` array order.

No server API, profile service, or RBAC changes. Release visibility uses **update-changelog** only (prepend `public/CHANGELOG.json` + changelog version sync migration).

## Affected components and interfaces

| Layer | Path | Change |
|-------|------|--------|
| Theme registry | `src/client/config/themes.ts` | `'stream'` on `ThemeMode`; `ThemeOption` after `ocean`, before `pearl`; `category: 'classic'` |
| Derived exports | Same file | `THEME_CYCLE`, `isThemeMode`, `getThemesByCategory('classic')` pick up Stream automatically |
| CSS tokens | `src/client/App.css` | New `[data-theme="stream"]` block (insert after `ocean`, before `pearl`) |
| Walkthrough assets | `src/shared/walkthroughAssets.ts` | `'stream'` in `DARK_FAMILY_THEMES` → `isDarkFamilyTheme('stream')` true |
| Profile UI | `src/client/components/ProfilePage.tsx` | **No code change** — options from `getThemesByCategory`; `data-testid="profile-theme-option-stream"` |
| Persistence / cycle | `src/client/hooks/useAppShell.ts` | **No code change** — `isThemeMode` + `THEME_CYCLE` |
| Tests | `ProfilePage.test.tsx`, `walkthroughAssets.test.ts` | Counts and dark-family lists |
| Release | `public/CHANGELOG.json`, `migrations/*_sync-changelog-version-*.sql` | Feature entry + `app_settings.current_changelog_version` |

### Registry contract (from spec)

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

### CSS contract

- `color-scheme: dark`
- Same custom property **names** as `[data-theme="dark"]` / `[data-theme="ocean"]` (full token depth per peer dark Classic themes)
- Accent tokens: `#1DB954` and lighter hover (e.g. lighten/mix like `ocean` / `ice`)
- Backgrounds: near-black (`#050506`, `#111113`, `#18181B` family — align with `dark` / spec preview)
- `--on-accent` and `--on-success`: dark foreground on bright green fills (pattern from `dark` / `ice`; satisfies `scripts/ci/check-theme-contrast.mjs`)

## Data, migration, and compatibility

| Topic | Decision |
|-------|----------|
| User theme storage | Unchanged: client `localStorage.theme` only |
| Database | Changelog sync migration only; no theme preference column |
| Invalid / legacy `localStorage` | Still falls back to `amergis` when value fails `isThemeMode` |
| `stream` after deploy | Valid once shipped; users on older builds without `stream` in `isThemeMode` would fall back until they upgrade |
| Semver | New user-facing **feature** → **minor** bump per update-changelog (current top: `1.45.0` → likely `1.46.0` at implementation) |
| Migration filename | `node scripts/next-migration-timestamp.mjs sync-changelog-version-<version-with-dashes>` per `.cursor/skills/update-changelog/SKILL.md` |

## Architecture decisions

1. **Insert position** — After `ocean`, before `pearl` in `THEME_OPTIONS` (recorded decision); drives Profile Classic order and `THEME_CYCLE`.
2. **CSS template** — Model token values on `[data-theme="dark"]` surfaces with `[data-theme="ocean"]` structure depth; accent `#1DB954` (not neon `#00FF85` from `ice`).
3. **No ProfilePage edits** — Dynamic rendering already maps `option.value` to test ids.
4. **Changelog** — Full update-changelog flow; UI copy avoids third-party brand names (description: "Near-black green accent").

## Acceptance criteria mapping

| AC | Verification |
|----|----------------|
| 1. Profile Classic + `profile-theme-option-stream` + selection | Tasks 1, 4; manual Profile |
| 2. Reload persistence `localStorage` + `data-theme` | Task 1 (`isThemeMode`); manual reload |
| 3. Cycle order ocean → stream → pearl | Task 1; manual header toggle |
| 4. Readable Profile / Agent Home + contrast lint | Tasks 2, 6; `npm run lint:check` |
| 5. `isDarkFamilyTheme('stream')` + walkthrough tests | Tasks 3, 5 |
| 6. `npm test` + `npm run lint:check` | Tasks 4–6, checkpoint |
| 7. Changelog + migration | Task 7 |

## Task list (index)

### Phase 1: Theme registration and tokens
- Task 1: Register Stream in `themes.ts`
- Task 2: Add `[data-theme="stream"]` in `App.css`
- Task 3: Add Stream to walkthrough dark family

### Checkpoint: Foundation
- `npm run lint:check` (includes `lint:theme-contrast`)

### Phase 2: Tests
- Task 4: Update `ProfilePage.test.tsx`
- Task 5: Update `walkthroughAssets.test.ts`
- Task 6: Full unit test sweep and fixes

### Checkpoint: Core
- `npm test`, `npm run lint:check`, `npm run build` (optional but recommended)

### Phase 3: Release notes
- Task 7: Changelog + version sync migration

### Checkpoint: Complete
- All spec acceptance criteria met; ready for PR review

## Risks and mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| `#1DB954` fails contrast lint on accent fills | Med | Set `--on-accent` / `--on-success` like `dark` and `ice`; run `npm run lint:check` in Task 2 checkpoint |
| Hard-coded Classic count **6** elsewhere | Low | Task 6 full `npm test`; grep for `profile-theme-option` counts if failures appear |
| Wrong cycle position | Low | Insert strictly between `ocean` and `pearl` in array; spot-check `THEME_CYCLE.indexOf` order |
| Changelog version mismatch | Low | Use helper for migration timestamp; match version string in JSON and SQL |

## Open questions

- None for V1 scope. Confirm semver at changelog task if branch contains other features (update-changelog analyzes diff).

## Repository checks (PR gate)

| Command | Purpose |
|---------|---------|
| `npm ci` | Clean install |
| `npm test` | Unit tests |
| `npm test -- --testPathPattern=ProfilePage` | Profile theme tests |
| `npm test -- --testPathPattern=walkthroughAssets` | Walkthrough dark-family tests |
| `npm run lint:check` | ESLint + `lint:theme-contrast` |
| `npm run build` | Production build sanity |

## Exclusions (per spec)

- Backend theme API, feature flags, new categories, Playwright suite (unless unit gaps), repo-wide theme refactor, third-party brand names in copy.