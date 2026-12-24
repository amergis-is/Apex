# Design — Apex Desktop Phase 1: Packaging, Onboarding, and Local Repo Clone

Status: Implemented (Phase 1 core) | Surface: `desktop/` Electron shell + `src/client/` workspace status

## Overview

Phase 1 lets a non-technical user download Apex Desktop, sign in, pick their team, and have that team's project files cloned to their computer with no local git setup. Once cloned, the project folder becomes the active workspace for the local Cursor SDK agent.

## Phase 1 Flow

```mermaid
flowchart TD
  A[User downloads Apex Desktop] --> B[Electron main process starts]
  A --> C[Local Node agent worker starts with Cursor SDK]
  B --> D[App opens]
  C --> D
  D --> E[Evaluate ADO teams for the user]
  E --> F[Pick your team]
  F --> H[Clone the team's repos with bundled git]
  H --> I[Set project folder as local agent workspace]
  I --> J[Open Apex Agent Home]
```

## Key Design Decisions

### 1. Hide local git setup (`dugite` behind `RepoCloner`)

Non-technical users must never install `git`, manage SSH keys, or see credential prompts.

- **Single engine:** Production uses `dugite` (`BundledGitRepoCloner`), which ships a portable `git` binary inside the app.
- **Interface boundary:** All clone calls go through `RepoCloner` (`desktop/src/main/services/onboarding/repoCloner.ts`). Demo mode uses `DemoRepoCloner` (creates local folders with no network). Tests use fakes.
- **Shallow clone:** Clones run with `--depth 1 --single-branch` on the repo's default branch to keep downloads fast.
- **Silent auth:** Credentials pass per-command via `-c http.extraHeader=Authorization: ...` with `GIT_TERMINAL_PROMPT=0`. Tokens never appear in the remote URL, logs, or UI error messages.
- **Safe retry and cancel:** Completed repos stay saved in `onboarding.json`. Cancelling or failing removes only partial folders that the cloner created, so retrying downloads only the remaining repos.

### 2. Team discovery (Stage A)

- **ADO teams are the pick item:** `AdoMcpOrgDirectory.listMyTeams` queries `@azure-devops/mcp` (`core_list_projects` and `core_list_project_teams` with `mine: true`) and returns each team with its project. Users only see teams they belong to, and an ADO admin already maintains those teams. No new admin screen is needed for Stage A.
- **Picking a team picks its project and all its repos:** `OnboardingService.selectTeam` loads every repo in the team's project. The user makes no technical choices.
- **Demo fallback:** When `APEX_DESKTOP_ORG_SOURCE=demo` (default for local dev), `DemoOrgDirectory` returns fixture teams and repos.

### 3. Local folder layout and workspace wiring

- Default clone root: `~/ApexRepos/<project>/<repo>`.
- Users can pick a different parent folder during the download step (`Change folder`).
- When all selected repos are on disk, `OnboardingService` calls `onWorkspaceReady` with the project folder (`~/ApexRepos/<project>`), which sets `LocalHomeChatService`'s workspace directory and prewarms the local agent.

#### Keeping the files current

- **When:** `WorkspaceUpdateService` checks every cloned repo when the app opens, every 30 minutes, after a first clone, and on **Update now** in the Workspace panel. Runs never overlap. It skips demo mode, unfinished setup, a running clone, and the admin skip.
- **How:** `GitRepoUpdater` (behind `RepoUpdater`, `desktop/src/main/services/onboarding/repoUpdater.ts`) fetches the default branch into the private ref `refs/apex/incoming`, then moves files with `git reset --keep`. It moves `origin/<branch>` only after the files move. Shallow clones fetch with `--depth 1`, so `merge --ff-only` cannot work: the new commit shares no history with the old one.
- **User work is safe:** The update pauses for edits, untracked files, local commits, another branch, or an unfinished merge or rebase. HEAD must be a known server commit (`origin/<branch>`, `refs/apex/base`, or `refs/apex/incoming`); any other HEAD is a local commit. The check runs again just before files move. An ignored file that the new version would replace also pauses the update.
- **Partial moves:** `refs/apex/moving` marks a move in progress. If a locked file stops it, the next run checks that the changed files equal the server version, then finishes the move.
- **Chat:** `ChatFileGate` lets files move only when no chat turn runs. A new turn waits up to 15 seconds for a running file step, then starts anyway. The fetch can run during chat.
- **Failures:** Chat continues on the current files, the panel shows a short message, and the next check tries again.

### 4. Zero-touch first run (no gate)

- `DesktopOnboardingStatus` (`src/client/components/DesktopOnboarding.tsx`) sits beside the desktop view in `src/client/App.tsx`. The app always renders. Browsers never see it because `window.apexDesktop` is absent.
- On the first state read, `OnboardingService.ensureStarted` signs in, skips setup for platform admins, and auto-picks the team when the directory returns exactly one. The background clone starts on its own (`startBackgroundClone`). The user makes no choices.
- A small **Workspace** button in the corner shows save status ("Saving files…", "Files saved", "Save failed"). Its panel holds the team switcher, the save folder, per-file progress with retry/cancel, and Start over. The panel opens on its own only when two or more teams exist and no choice is saved yet, and it remembers the pick.
- Panel words avoid "repo", "git", and "download": the UI says "Team", "project files", and "Save files". The Stage B admin screen keeps the web app's words (Team, Project, Repository) because admins already know them.
- **Platform admins skip setup fully.** The bundles endpoint (`GET /api/platform-admin/desktop-teams/mine`) returns a server-verified `isSuperAdmin` flag. The desktop main process reads it with the session cookies. When true, state stays `skippedForAdmin` at step `complete` (no team, no clone) and the Workspace panel offers **Set up my workspace** for when the admin wants files (`startWorkspaceSetup` clears the skip and resolves the team).

### 5. Packaging (`electron-builder`)

- Config: `desktop/electron-builder.yml`.
- Target: Windows x64 NSIS one-click installer (`dist:dev`, `dist:staging`, `dist:prod`) plus unpacked directory build (`pack:dir`) for fast local verification.
- **ASAR unpack:** `node_modules/dugite/git/**/*` is unpacked via `asarUnpack` so `dugite` can execute `git.exe` directly from disk.
- Protocol registration: registers the `apex://` scheme on install.
- Output directory: `desktop/release/` (gitignored).

## Stage B — Admin-Mapped Team Bundles (Super Admin in the web app, built)

Stage A uses ADO teams as-is, so every repo in the team's project gets cloned. Stage B moves the last technical choice to a Super Admin. It reuses the admin model the web app already has. Apex and MaxView are Apex projects, and Super Admins control platform setup for them in Platform Admin.

- **Super Admin only:** Reuse the existing Super Admin check (`src/server/utils/superAdmin.ts`, email list per environment) on the server and the existing Platform Admin gate in the client. No new permission key in the first version.
- **New Platform Admin tab:** Add a **Desktop Teams** tab next to the existing tabs (Access, Menu, User Access, Builds, Flags, Skills, Walkthroughs, Observability).
- **Admin words stay web words:** The admin screen keeps the web app's vocabulary: Team, Project, and Repository. Admins already know these words. Only the end-user wizard uses plain words.
- **Bundle fields:** Each bundle holds a display name (the name the user sees), an ADO organization and project, the selected repositories, and an enabled flag. An optional Apex project link ties the bundle to platform permissions and reporting.
- **Server storage:** Store bundles on the Apex server in a new table (one migration). Suggested fields: `id`, `display_name`, `ado_org`, `ado_project`, `repositories` (JSON list of repo ids and names), `apex_project`, `enabled`, `created_at`, `updated_at`.
- **API:** Admin CRUD under `/api/platform-admin/desktop-teams` behind the Super Admin check. One read endpoint for signed-in desktop users returns their enabled bundles.
- **Desktop reads bundles at sign-in:** The desktop main process calls the Apex API with the saved web session cookies from its Electron partition. It intersects bundles with the user's ADO team memberships, so a user only sees bundles for teams they belong to. The intersection matches on ADO project name (case-insensitive) and, when the desktop app is configured with an ADO organization, on that organization too. A matched team takes the bundle display name. Its repositories come from the bundle, with clone URLs built as `https://dev.azure.com/<org>/<project>/_git/<repo>`. If the bundle fetch fails or no bundle matches, the directory falls back to every ADO team and repository (Stage A behavior).
- **Validation:** Check each mapped repository against ADO at sign-in. Drop missing repositories and warn admins about stale mapping. Merge and de-duplicate repositories when a user belongs to several teams.
- **No first-run wizard:** The user experience holds no setup screens. The app opens at once, the team auto-picks from the bundle, and files clone in the background behind the Workspace status button. The team choice appears only when a user has two or more teams and no saved choice. Platform admins skip setup fully (see §4).

## Remaining Follow-Ups (Post-Phase 1)

1. **Entra SSO token provider:** Replace `DemoIdentityProvider` and `EnvPatAuthProvider` (`APEX_DESKTOP_ADO_PAT`) with a real Entra token provider for Azure DevOps clones.
2. **Code signing and distribution:** Enable Windows code signing in `desktop/electron-builder.yml` and publish installers via CI / Intune.
3. **Next diagram steps:** Continue building the workflows that branch after the repos are cloned locally.
