# Implementation Plan: Blossom theme in Profile settings (#377)

Source spec: `spec/SPEC-blossom-theme.md`

Related issue: [#377](https://github.com/amergis-is/Apex/issues/377)

Task list: `tasks/blossom-theme-todo.md`

## Overview

Add a light theme named Blossom, with white surfaces and a deep pink accent, to Profile > Theme > Classic. The work is one theme config entry, one block of color variables, a small set of Blossom-only CSS corrections, one comment and tests. It ships as one PR. The picker, the storage code and the light or dark classification already work from config, so their logic does not change.

## Affected components

| Layer | Path | Change |
| --- | --- | --- |
| Theme config | `src/client/config/themes.ts` | Add `blossom` to `ThemeMode`. Add one `THEME_OPTIONS` entry directly after Pearl. |
| Color variables | `src/client/App.css` | Add a `[data-theme="blossom"]` block directly after the Pearl block (Pearl is at lines 317-355). |
| Releases styles | `src/client/components/ReleaseView.css` | Blossom rules for the create button, dialogs and form fields. |
| Details panel styles | `src/client/components/DetailsPanel.css` | Blossom rules for related-item state labels and two hover colors. |
| Classification | `src/shared/walkthroughAssets.ts` | Comment only: name Blossom as a light theme. |
| Picker | `src/client/components/ProfilePage.tsx` | No change. It renders cards from the config. |
| App shell | `src/client/hooks/useAppShell.ts` | No change. It validates the stored value with `isThemeMode` and sets `data-theme`. |
| Diagram canvas | `src/client/components/ExcalidrawAdapter.tsx` | No change. It uses `isDarkFamilyTheme`. |
| Mermaid diagrams | `src/client/components/MarkdownWithMermaid.tsx` | No change. It reads the color tokens and renders again when `data-theme` changes. |
| Tests | `src/client/config/__tests__/themes.test.ts` (new), `src/client/components/__tests__/ProfilePage.test.tsx`, `src/client/hooks/__tests__/useAppShell.test.ts`, `src/server/__tests__/walkthroughAssets.test.ts` | See the task list. |

## Interfaces and data

- `ThemeMode` gains the member `blossom`. No code uses an exhaustive map of `ThemeMode`, so no other file needs an entry.
- `THEME_CYCLE`, `isThemeMode`, `getThemeOption` and `getThemesByCategory` are derived from `THEME_OPTIONS`. They include Blossom with no edit.
- `localStorage` key `theme` can now hold `blossom`. The key, the `amergis` fallback and the `data-theme` attribute do not change.
- No server, API, database, permission or feature flag change.

## Architecture decisions

1. **Ship the option and its color block in the same task.** An option without its block would fall back to the Light values in `:root` and look wrong.
2. **Use the palette in the spec as written.** The new test calculates the contrast ratios and the hue difference. If a value fails, change the shade within the limits in the spec and record the change in the PR.
3. **Do not define glow or Work Board status variables.** Blossom takes them from `:root`, as Pearl does.
4. **Write corrections as `[data-theme="blossom"]` rules in the same files.** Do not edit the shared rules, because issue #377 excludes changes to other themes. Do not add JavaScript theme checks.
5. **The attribute selector also settles stylesheet order.** `ReleaseView.css` and `DetailsPanel.css` both define a global `.modal-content`. Today the result depends on which file loads last. The Blossom selector is more specific than both, so the dialog has the same surface in either order.
6. **Set colors only.** The Blossom dialog rules must not set size, padding or radius, because the two dialog styles differ there. The page overlay behind a dialog stays as it is.
7. **Fields use `--bg-secondary` on a `--bg-primary` dialog.** This follows `.cursor/rules/ui-design-standards.mdc` and keeps fields visible on white.
8. **Add a focus rule for fields.** The operating-system dark block removes the outline and shows focus with a blue border only. Without a Blossom focus rule, the new border color would hide the focus state.
9. **Do not correct `.btn-primary` or `.btn-secondary`.** Their base rules come later in `ReleaseView.css` and already override the dark block with tokens.
10. **Restore state label colors inside a `prefers-color-scheme: dark` block.** The rules repeat the existing light-mode values and apply only where the defect occurs.

### Correction rules for ReleaseView.css

Place these at the end of the file.

    [data-theme="blossom"] .btn-create-release {
      background-color: var(--accent-color);
      color: var(--on-accent);
    }

    [data-theme="blossom"] .btn-create-release:hover {
      background-color: var(--accent-hover);
    }

    [data-theme="blossom"] .modal-content {
      background: var(--bg-primary);
    }

    [data-theme="blossom"] .modal-content h3,
    [data-theme="blossom"] .form-group label {
      color: var(--text-primary);
    }

    [data-theme="blossom"] .form-group input,
    [data-theme="blossom"] .form-group select,
    [data-theme="blossom"] .form-group textarea {
      background: var(--bg-secondary);
      border-color: var(--border-color);
      color: var(--text-primary);
    }

    [data-theme="blossom"] .form-group input:focus,
    [data-theme="blossom"] .form-group select:focus,
    [data-theme="blossom"] .form-group textarea:focus {
      border-color: var(--accent-color);
    }

### Addition found while planning

In `DetailsPanel.css`, `.link-button` and `.modal-btn-confirm` use the accent at rest but a fixed blue `#005a9e` on hover. In Blossom, a pink button would turn blue. The spec lets us correct similar defects in the same way, so Task 5 sets these two hovers to `--accent-hover` in Blossom only.

## Migration and compatibility

- No data migration. Stored themes stay valid.
- If the PR is reverted, a stored `blossom` fails `isThemeMode` and the app uses `amergis`. No cleanup is necessary.
- The 18 existing themes keep their values, labels and order. Blossom goes between Pearl and Midnight. `toggleTheme` has no callers, so the new position affects only the picker.

## Acceptance criteria mapping

| AC | Tasks | Evidence |
| --- | --- | --- |
| 1 Option and category counts | 1, 2 | Theme test, Profile test, page check |
| 2 Changes at once | 2, 6 | App shell test, page check |
| 3 Restored after a reload | 2, 6 | App shell test, Profile test, page check |
| 4 White, pale pink and deep pink surfaces | 1, 4, 5, 6 | Page check |
| 5 Text contrast | 1 | Theme test |
| 6 Accent contrast | 1 | Theme test |
| 7 Error color | 1 | Theme test |
| 8 No unreadable text or dark surfaces | 4, 5, 6 | Page check in both operating-system modes |
| 9 Logos and Diagram canvas | 3, 6 | Classification test, page check |
| 10 Keyboard | 6 | Page check |
| 11 Same variables as Pearl, no glow | 1 | Theme test |
| 12 Other themes do not change | 7 | Diff review, comparison with main |
| 13 Automated tests | 1, 2, 3, 7 | Focused Jest runs |

## Task list (index)

### Phase 1: Theme and tests
- Task 1: Add the Blossom option and its colors
- Task 2: Test selection and restore
- Task 3: Confirm the light classification

### Checkpoint: Blossom can be selected

### Phase 2: Corrections
- Task 4: Correct the Releases button and dialogs
- Task 5: Correct the details panel

### Checkpoint: Known defects corrected

### Phase 3: Verification
- Task 6: Do the Blossom page check
- Task 7: Check the other themes and prepare the PR

### Checkpoint: Complete

Task 1 comes first. Tasks 2 to 5 depend only on Task 1 and touch different files, so they can run in parallel. Tasks 6 and 7 come last.

## Risks and mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Jest does not load real CSS, so tests cannot find a dark surface or a rule that does not apply | High | Task 6 is a manual check in light and dark operating-system modes, with screenshots |
| The full app needs Redis, Dapr, a database and sign-in, so the delivery environment might not run it | High | If the page check cannot run, leave its boxes unchecked and say so in the PR. A person must do it before merge |
| Some light-mode state labels have low contrast. By hand calculation: active about 2.5:1, done about 3.7:1, new about 4.0:1 | Medium | The spec keeps these colors, and Light and Pearl show them today. Add a screenshot to the PR. Do not change them without approval |
| The white and pale pink chips are faint on the Blossom preview, because chips have no border. Pearl has a similar effect | Low | The spec sets these colors and excludes picker layout changes. Add a screenshot to the PR |
| Accent text on a pink tint, such as a selected or drag state, can fall below 4.5:1 | Medium | Look for it in Task 6. If it is hard to read, darken the accent toward `#AD1457` and run the theme test again |
| A Blossom rule uses a fixed light text color on an accent fill, and CI fails | Low | Use `--on-accent`. Run `npm run lint:theme-contrast` |
| The page check finds many defects | Medium | Correct defects that break an acceptance criterion, in Blossom only. If the corrections need more than five files, stop and report before continuing |

## Assumptions to review

1. The two hover corrections in Task 5 are in scope under the similar-defect rule in the spec.
2. Surfaces that are dark by design in every light theme stay dark if their text is readable. Examples are the source code view, the undo message and the avatar crop area.
3. Fixed blue items that do not use the accent stay as they are if they are readable. Examples are calendar tags and `.btn-create-ado-confirm`.

## Focused verification

    npx tsc -p tsconfig.client.json --noEmit
    npx tsc -p tsconfig.server.json --noEmit
    npx jest src/client/config/__tests__/themes.test.ts
    npx jest src/client/components/__tests__/ProfilePage.test.tsx
    npx jest src/client/hooks/__tests__/useAppShell.test.ts
    npx jest src/server/__tests__/walkthroughAssets.test.ts
    npx jest src/client/components/__tests__/WalkthroughRenderer.test.tsx
    npm run lint:theme-contrast

`lint:theme-contrast` is not in the spec. It is a small script that PR CI runs as part of `lint:check`. PR CI runs the full lint, build and test suites.

## Open questions

None.
