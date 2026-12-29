# Implementation Plan: Teal classic UI theme

Source spec: `spec/SPEC-teal-classic-theme.md`  
Primary issue: [GitHub #358](https://github.com/amergis-is/Apex/issues/358)

## Overview

Add **Teal** as a selectable **Classic** theme in Profile → Theme. Teal uses the existing theme pipeline (catalog registration, `[data-theme]` CSS tokens, `localStorage` persistence, walkthrough logo resolution). Surfaces must read **observably darker than Ocean** while keeping readable text and WCAG 2.1 AA contrast on accent fills. No server, database, or API work.

## Architecture decisions

| Decision | Rationale |
|----------|-----------|
| Register `'teal'` immediately after `'ocean'` in `THEME_OPTIONS` | Matches product ordering and spec; Pearl stays after Teal in Classic list. |
| Mirror Ocean’s full classic token set in `App.css` | Components already consume CSS variables; no JS theme branches. |
| Treat Teal as dark family in `walkthroughAssets.ts` | Same as Ocean: `color-scheme: dark`, inverse brand lockups in walkthroughs. |
| Darken Ocean ladder by stepping surface hex values down | No fixed brand palette from design; visual comparison + contrast lint validate. |
| Do not edit Ocean or other theme blocks | Spec exclusion; reduces regression risk. |
| `THEME_CYCLE` unchanged in code | It is derived from `THEME_OPTIONS.map`; Teal joins the user-menu cycle automatically. |

## Affected components and interfaces

### Client catalog — `src/client/config/themes.ts`

- **`ThemeMode`**: add `|'teal'` to the union.
- **`THEME_OPTIONS`**: insert entry after Ocean (`value: 'teal'`, `label: 'Teal'`, `description: 'Deep sea teal'`, `category: 'classic'`, `preview`, `accents`).
- **Downstream consumers** (read-only for this PR): `isThemeMode`, `getThemeOption`, `getThemesByCategory`, `THEME_CYCLE`.

### Styles — `src/client/App.css`

- New **`[data-theme="teal"]`** block with the same custom properties as `[data-theme="ocean"]` (approximately lines 277–314 today).
- Set `color-scheme: dark`.
- **No** `--glow-*` tokens (neon-only).

### Shared assets — `src/shared/walkthroughAssets.ts`

- Add `'teal'` to **`DARK_FAMILY_THEMES`** `Set` (place near `'ocean'` for readability).
- **`isDarkFamilyTheme(theme)`** and **`resolveThemedImageUrl(url, theme)`** behavior for Teal matches Ocean without further code.

### Persistence — `src/client/hooks/useAppShell.ts`

- **No changes expected.** Theme apply path: `useEffect` sets `document.documentElement` `data-theme` and `localStorage.setItem('theme', theme)`. Initial state uses `isThemeMode(stored)` with fallback `'amergis'`.

### Profile UI — `src/client/components/ProfilePage.tsx`

- **No changes expected.** Options render via `getThemesByCategory`; test ids are `profile-theme-option-${option.value}`.

## Data, migration, and compatibility

| Topic | Decision |
|-------|----------|
| PostgreSQL / API | None |
| Stored `localStorage.theme` | Additive: `'teal'` becomes valid via `isThemeMode` |
| Unknown legacy values | Still fall back to `'amergis'` |
| Atmosphere / Neon categories | Unchanged counts (6 each) |
| Classic category count | 6 → **7** |

## Acceptance criteria mapping

| Spec AC | How we verify |
|---------|----------------|
| 1. Selection and persistence | Task 1 + 2; manual Profile select + full reload |
| 2. Chrome consistency | Task 2; manual shell spot-check |
| 3. Depth vs Ocean | Task 2 palette; manual side-by-side with Ocean |
| 4. Accessibility | Task 2 tokens; `npm run lint:theme-contrast`; document `--on-accent` ratio in PR if needed |
| 5. Assets (inverse logos) | Task 3 + Task 4 tests |
| 6. CI | Task 5: `npm test`, `npm run lint:check` |

## Task list

### Phase 1: Registration and tokens

- [ ] Task 1: Register Teal in theme catalog
- [ ] Task 2: Add `[data-theme="teal"]` CSS token block

### Checkpoint: Tokens wired

- [ ] `npm run build` succeeds
- [ ] Dev: select Teal on Profile; `document.documentElement.getAttribute('data-theme')` is `teal`

### Phase 2: Assets and tests

- [ ] Task 3: Add Teal to dark-family walkthrough set
- [ ] Task 4: Update theme enumeration unit tests

### Checkpoint: Automated tests

- [ ] `npm test` passes for `ProfilePage.test.tsx` and `walkthroughAssets.test.ts`

### Phase 3: Quality gate

- [ ] Task 5: CI lint check and manual verification

### Checkpoint: Complete

- [ ] All spec acceptance criteria met
- [ ] Ready for delivery PR (#358)

## Risks and mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Teal surfaces not visibly darker than Ocean | Medium | Compare `--bg-primary` / `--bg-secondary` against Ocean; adjust before PR |
| `--on-accent` fails WCAG on `--accent-color` | High | Tune accent or on-accent hex; follow `.cursor/skills/resolve-theme-contrast/SKILL.md` for component rules |
| `preview` / `accents` out of sync with CSS | Low | Set catalog chips after CSS hex values are final (Task 1 after or with Task 2) |
| Missed hard-coded theme counts elsewhere | Low | Grep for `toHaveLength(6)` with classic context; spec lists primary test files |

## Open questions

- None for V1; picker copy (**Deep sea teal**) and dark-family behavior are resolved in the spec.

## Repository checks (PR definition of done)

| Command | Purpose |
|---------|----------|
| `npm test` | Unit tests including Profile and walkthrough assets |
| `npm run lint:check` | ESLint + `lint:theme-contrast` + codemap |
| `npm run build` | Production build |
| `npm run dev` | Manual persistence and Ocean comparison (optional) |
| `npm run test:e2e` | Profile theme specs when DB/env available (deferred per spec) |

## Out of scope (unchanged)

Changelog unless delivery playbook requires it; GitHub/ADO writes; Ocean token edits; neon glow; server theme sync; E2E expansion beyond existing specs.
