# Design — Apex Desktop Phase 1: Packaging, Onboarding, and Local Repo Clone

Status: Implemented (Phase 1 core) | Surface: `desktop/` Electron shell + `src/client/` workspace status

## Overview

Phase 1 lets a non-technical user open Apex Desktop, sign in, ask to join a team, and get that team's project files and rules with no local git setup. The project folder then becomes the workspace for the local Cursor SDK agent. The user needs no Azure DevOps account.

## Phase 1 Flow

```mermaid
flowchart TD
  A[User opens Apex Desktop] --> B[Sign in with Entra]
  B --> C{Platform admin?}
  C -->|Skips setup| J[Open Apex]
  C -->|No, or wants files| D[Choose one or more teams]
  D --> E[Request to join and wait]
  E -->|Declined or cancelled| D
  E -->|Admin approves in Apex| F[Save files and apply team rules]
  F --> G[You are all set, with starter questions]
  G --> J
  J --> K[Files, teams, and rules stay current]
```

## Key Design Decisions

### 1. Hide local git setup (`dugite` behind `RepoCloner`)

Non-technical users must never install `git`, manage SSH keys, or see credential prompts.

- **Single engine:** Production uses `dugite` (`BundledGitRepoCloner`), which ships a portable `git` binary inside the app.
- **Interface boundary:** All clone calls go through `RepoCloner` (`desktop/src/main/services/onboarding/repoCloner.ts`). Demo mode uses `DemoRepoCloner` (creates local folders with no network). Tests use fakes.
- **Shallow clone:** Clones run with `--depth 1 --single-branch` on the repo's default branch to keep downloads fast.
- **Silent auth:** The server's Azure DevOps credential (`ADO_AUTH_MODE`, `adoAuthProvider.ts`) stays on the Apex server. `ApexApi.getGitAuth` gives git an address swap (`url.<apex>.insteadOf`) and the user's Apex session cookie through `GIT_CONFIG_*` environment values. Git then downloads through Apex, while `origin` keeps the real Azure DevOps address. The cookie never appears in the remote URL, the command line, logs, or UI error messages.
- **Read-only download route:** `desktopGitDownloadService.ts` forwards only `info/refs` (upload-pack) and `git-upload-pack`. No push route exists. Each call checks that the user has an approved membership in an enabled team that lists the repository.
- **Git LFS:** The route does not carry LFS files. Git saves the small pointer files instead (`GIT_LFS_SKIP_SMUDGE=1`).
- **Safe retry and cancel:** Completed repos stay saved in `onboarding.json`. Cancelling or failing removes only partial folders that the cloner created, so retrying downloads only the remaining repos.

### 2. Teams and membership

- **Teams live in Apex.** A Super Admin sets up each team in Platform Admin → Desktop Teams: name, a short description, repositories, and optional rules. A repository entry is `Repository` (the team's project) or `Project/Repository` (another project in the same organization).
- **People join a team, and the team connects to repositories.** When an admin adds a repository, every member gets it at the next sync.
- **Requests:** `desktop_team_memberships` holds one row per person and team: pending, approved, or rejected. Super Admins get a notification for each request, and the requester gets one for the decision. A Super Admin who asks to join is approved at once.
- **What a user can see:** Repository names show before approval. Repository addresses and rules arrive only after approval.
- **Removal:** Removing a member stops downloads and updates. It does not delete files already on that computer.
- **Source:** `APEX_DESKTOP_ORG_SOURCE` is `apex` (default) or `demo`. Demo teams approve themselves after 8 seconds and use `~/ApexReposDemo`.

### 3. Local folder layout and workspace wiring

- Default clone root: `~/ApexRepos/<project>/<repo>`.
- Users can pick a different parent folder in the Workspace panel, during or after setup. Files download again to the new folder.
- When all selected repos are on disk, `OnboardingService` calls `onWorkspaceReady` with the project folder (`~/ApexRepos/<project>`), or with `~/ApexRepos` when the teams use several projects. That sets `LocalHomeChatService`'s workspace directory and prewarms the local agent.

#### Keeping the files current

- **When:** `WorkspaceUpdateService` checks every cloned repo when the app opens, every 30 minutes, after a first clone, and on **Update now** in the Workspace panel. Runs never overlap. It skips demo mode, unfinished setup, a running clone, and the admin skip.
- **How:** `GitRepoUpdater` (behind `RepoUpdater`, `desktop/src/main/services/onboarding/repoUpdater.ts`) fetches the default branch into the private ref `refs/apex/incoming`, then moves files with `git reset --keep`. It moves `origin/<branch>` only after the files move. Shallow clones fetch with `--depth 1`, so `merge --ff-only` cannot work: the new commit shares no history with the old one.
- **User work is safe:** The update pauses for edits, untracked files, local commits, another branch, or an unfinished merge or rebase. HEAD must be a known server commit (`origin/<branch>`, `refs/apex/base`, or `refs/apex/incoming`); any other HEAD is a local commit. The check runs again just before files move. An ignored file that the new version would replace also pauses the update.
- **Partial moves:** `refs/apex/moving` marks a move in progress. If a locked file stops it, the next run checks that the changed files equal the server version, then finishes the move.
- **Chat:** `ChatFileGate` lets files move only when no chat turn runs. A new turn waits up to 15 seconds for a running file step, then starts anyway. The fetch can run during chat.
- **Failures:** Chat continues on the current files, the panel shows a short message, and the next check tries again.

### 4. First run

- `DesktopOnboardingGate` (`src/client/components/DesktopOnboarding.tsx`) covers the app until setup is complete. Browsers never see it because `window.apexDesktop` is absent.
- **Steps:** `sign-in`, `select-team`, `waiting`, `clone`, `complete`. The server owns the user, teams, and status. The desktop app saves only its own choices and the download results.
- **Team details stay closed.** The user sees each team's name and description. **What does this team include?** shows the repositories.
- **Waiting:** The screen asks Apex for news every 5 seconds and moves on by itself after approval.
- **Download:** It starts by itself and shows one progress bar. One failed repository does not stop the others, and a retry downloads only what is missing.
- **Ending:** After setup in this launch, one screen names the teams and offers three starter questions. A question starts a chat on Home. Later launches go straight to Home.
- **After setup:** The app opens at once, also with no connection. Teams sync every 10 minutes. New repositories download in the background with no setup screen.
- **Workspace button:** Its panel shows teams, files, the save folder, and retry. Users can join more teams there.
- **Platform admins can skip.** The main process checks `isSuperAdmin` from the server before it allows the skip. **Set up my workspace** starts setup later.

### Team rules

- `teamRules.ts` writes each approved team's rules to `<workspace>/.cursor/rules/apex-team-<id>.mdc` and removes the file when the user leaves the team. It does not touch other files in that folder.
- The agent worker loads project settings (`settingSources: ['project']`) and reloads them when the rules change.

### Chat access

- The server's `CURSOR_API_KEY` must be a service account key. It stays on the server.
- The server calls Cursor's `POST /v1/sub-tokens` with the user's email. The user must be an active member of the Cursor team.
- The desktop app keeps the token in memory and replaces it 15 minutes before it ends.
- Before each use of a saved token, the app checks that the user still has a team. Cursor has no way to cancel a token, so a removed user's token stays valid at Cursor until it ends.
- With no key on the server, and in demo mode, the chat uses the computer's own Cursor key or sign-in.
- Not yet proven: that `@cursor/sdk` accepts this token for a local agent.

### 5. Packaging (`electron-builder`)

- Config: `desktop/electron-builder.yml`.
- Target: Windows x64 NSIS one-click installer (`dist:dev`, `dist:staging`, `dist:prod`) plus unpacked directory build (`pack:dir`) for fast local verification.
- **ASAR unpack:** `node_modules/dugite/git/**/*` is unpacked via `asarUnpack` so `dugite` can execute `git.exe` directly from disk.
- Protocol registration: registers the `apex://` scheme on install.
- Output directory: `desktop/release/` (gitignored).

## Server API

All routes sit under `/api/platform-admin/desktop-teams`.

| Route | Who | Use |
| --- | --- | --- |
| `GET /mine` | Signed-in user | User, Super Admin flag, and teams with status |
| `POST /join`, `DELETE /join/:teamId` | Signed-in user | Ask to join, or cancel |
| `/git/...` | Approved member | Read-only repository download |
| `POST /chat-token` | Approved member or Super Admin | One-hour Cursor token for the local chat |
| Team create, edit, and delete | Super Admin | Team setup |
| `/members` routes | Super Admin | Approve, reject, and remove |

## Remaining Follow-Ups (Post-Phase 1)

1. **Git LFS:** Carry LFS files through the download route if a team needs them.
2. **Code signing and distribution:** Enable Windows code signing in `desktop/electron-builder.yml` and publish installers via CI / Intune.
3. **Next diagram steps:** Continue building the workflows that branch after the repos are cloned locally.
