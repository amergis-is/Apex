# Spec: Teal classic UI theme — V1

## Filed issues

- Primary: [GitHub #358 — Add Teal classic UI theme (darker than Ocean)](https://github.com/amergis-is/Apex/issues/358)

## Objective

Add a new **Teal** appearance under Profile → Theme → **Classic**. Users get a flat classic palette with teal accents and surfaces **observably darker than Ocean**, while staying readable. The theme uses the same registration, CSS token, persistence, and asset-resolution pipeline as existing classic themes. Success means Teal is selectable, persisted, applied across app chrome, contrast-safe on accent fills, and covered by updated automated tests.

## Scope

1. Extend `ThemeMode` with `'teal'` and add a `THEME_OPTIONS` entry (`category: 'classic'`, label **Teal**, description **Deep sea teal**, `preview` gradient, `accents` tuple) in `src/client/config/themes.ts`. Place Teal immediately after Ocean in the array.
2. Add a `[data-theme="teal"]` block in `src/client/App.css` with the same custom properties as other classic dark themes (mirror structure of `[data-theme="ocean"]`). Set `color-scheme: dark`. Implement surfaces **darker than Ocean** (requester: “just something darker”); keep a coherent teal accent family.
3. Add `'teal'` to `DARK_FAMILY_THEMES` in `src/shared/walkthroughAssets.ts` so curated walkthrough logos resolve to inverse variants.
4. Rely on existing `useAppShell` behavior: `document.documentElement.setAttribute('data-theme', theme)` and `localStorage.setItem('theme', theme)`. No new persistence API.
5. Update tests that enumerate themes or assert classic category counts (notably `ProfilePage.test.tsx` and `walkthroughAssets.test.ts`).
6. Ensure Teal tokens pass `npm run lint:theme-contrast` and that `--on-accent` (and `--on-success` where accent/success fills use foreground rules) meet **WCAG 2.1 AA** (4.5:1 normal text on accent fills).

## Exclusions

- Do not change Ocean or any other existing theme’s tokens or metadata.
- No neon glow tokens (`--glow-*`), new theme categories, or unrelated UI refactors.
- No database migrations, server API changes, or feature flags.
- No Azure DevOps or GitHub issue/PR writes as part of this work item (delivery opens the PR separately).
- No changelog entry unless the delivery playbook requires it in the same PR (defer to implementation phase).

## Assumptions

1. **Palette:** No fixed brand hex from design. The implementer darkens Ocean’s surface ladder and related brand tokens until Teal is clearly darker; teal accents stay in the same family as Ocean. WCAG and visual comparison to Ocean validate the result.
2. **Description:** Picker copy is **Deep sea teal** (requester confirmed).
3. **Dark family:** Teal is treated like Ocean (dark `color-scheme`, inverse walkthrough logos).
4. **Label:** UI label is **Teal**.
5. **Ordering:** Teal appears in the Classic picker after Ocean, matching `THEME_OPTIONS` order.
6. **Default theme:** Unchanged; invalid `localStorage` values still fall back per `useAppShell` (default `'amergis'`).
7. **Shipped theme system:** Behavior for all other themes remains unchanged; only the catalog and Teal tokens are additive.

## Commands

| Purpose | Command |
|---------|---------|
| Dev (full stack) | `npm run dev` |
| Build | `npm run build` |
| Unit tests | `npm test` |
| ESLint + theme contrast + codemap | `npm run lint:check` |
| Theme contrast only | `npm run lint:theme-contrast` |
| E2E (when DB available) | `npm run test:e2e` |

## Project structure (touch points)

| Path | Role |
|------|------|
| `src/client/config/themes.ts` | Theme catalog and types |
| `src/client/App.css` | Per-theme CSS custom properties |
| `src/shared/walkthroughAssets.ts` | Dark-family theme set for assets |
| `src/client/hooks/useAppShell.ts` | Read-only for this feature (no change expected) |
| `src/client/components/ProfilePage.tsx` | Renders themes from catalog (no change expected unless UX bug) |
| `src/client/components/__tests__/ProfilePage.test.tsx` | Classic theme count and picker tests |
| `src/server/__tests__/walkthroughAssets.test.ts` | `isDarkFamilyTheme` cases |

## Code style

Follow existing classic theme patterns. Register the mode and preview metadata:

```typescript
// themes.ts — pattern; implementer sets preview/accents from finalized tokens
{
  value: 'teal',
  label: 'Teal',
  description: 'Deep sea teal',
  category: 'classic',
  preview: 'linear-gradient(135deg, …)',
  accents: ['…', '…', '…'],
}
```

Define tokens in `App.css` with the same property set as Ocean:

```css
[data-theme="ocean"] {
  color-scheme: dark;
  --bg-primary: #0A1F1C;
  --accent-color: #2DD4BF;
  --on-accent: #04201C;
  /* …full classic token set… */
}
```

Use CSS variables in components per `.cursor/rules/ui-design-standards.mdc`. Do not add JS theme branches or hardcoded colors.

## Testing strategy

| Level | What to verify |
|-------|----------------|
| Unit — `walkthroughAssets.test.ts` | `'teal'` in dark-family `it.each`; optional `resolveThemedImageUrl` case for teal |
| Unit — `ProfilePage.test.tsx` | Classic category shows **7** theme options (not 6); `profile-theme-option-teal` present when Classic selected |
| Unit — targeted | Any test that hard-codes total `THEME_OPTIONS` length or classic-only count |
| CI — `lint:theme-contrast` | No regressions; Teal block uses `--on-accent` on accent fills per existing rules |
| Manual | Select Teal on Profile, reload: persistence and chrome colors; compare side-by-side with Ocean for darker surfaces; spot-check walkthrough step with brand lockup |
| E2E | Run `profile-page` / theme persistence specs when environment allows (some cases are currently skipped) |

Contrast for `--on-accent` on `--accent-color`: validate with the same method the team uses for Ocean (manual tooling or existing checks). Document measured ratio in the PR if no automated per-theme contrast test exists for Apex classic themes.

## Boundaries

- **Always:** Run `npm test` and `npm run lint:check` before PR; match naming (`teal`, `data-theme="teal"`); keep Ocean tokens unchanged.
- **Ask first:** Changing default fallback theme; reordering all Classic themes for product reasons; adding new walkthrough asset variants beyond inverse/default resolution.
- **Never:** Commit secrets; weaken or delete theme tests to make counts pass; add neon glow to Teal; edit unrelated modules.

## Success criteria (acceptance)

1. **Selection and persistence:** Teal appears under Profile → Theme → Classic, can be selected, and survives full page reload via `localStorage` / `data-theme`.
2. **Chrome consistency:** Header, navigation, cards, inputs, and other shell UI use Teal tokens (no fallback to wrong theme) after selection.
3. **Depth vs Ocean:** Surfaces are observably darker than Ocean at comparable UI regions (page background, secondary surfaces) while text remains readable.
4. **Accessibility:** `--on-accent` (and related semantic foreground tokens on accent/success fills) meet WCAG 2.1 AA on Teal accent fills.
5. **Assets:** `resolveThemedImageUrl` returns inverse brand URLs for `teal` (same behavior as `ocean`).
6. **CI:** Unit tests for theme catalog / profile classic list and walkthrough dark-family themes pass; `npm run lint:check` passes.

## Out of scope (deferred)

- User-menu quick theme cycle UX changes (inherits `THEME_CYCLE` automatically).
- Per-theme Mermaid or Excalidraw styling beyond existing `isDarkFamilyTheme` usage.
- Server-side theme preference sync (not in current product model).
- Renaming or merging Ocean and Teal.

## Resolved decisions (requester)

| Topic | Decision |
|-------|----------|
| Palette | Darker than Ocean; implementer chooses specific hex (“just something darker”). |
| Picker description | **Deep sea teal** |

---

*Status: proposed — awaiting approval before Plan phase.*