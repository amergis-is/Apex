---
name: apex-local-setup
description: Sets up and runs Apex on a developer machine. Checks the tools, builds .env from the Dev App Service settings, prepares a local or Dev database, starts the app, and verifies it. Use when the user wants to set up, run, start, stop, or troubleshoot Apex locally, configure the Apex .env file, or test on localhost instead of deploying to Dev.
---

# Apex local setup

Run every command from the repo root. Do the steps in order and report the evidence for each one.

## Rules

- Never print or commit a secret. Show key names only. Do not `cat` `.env`.
- On the Dev database, never run a migration, and never remove `AI_ORCHESTRATOR_ENABLED=false` or `BACKGROUND_JOBS_MODE=off`. A local orchestrator claims shared rows and marks document runs as sent without sending them, so a teammate's run is lost.
- Ask before you add an Azure firewall rule, switch branches, or stop a process you did not start.

## 1. Choose the database

Ask the user, with the local database first:

| Choice | Use it for | Limits |
|---|---|---|
| `local` (recommended) | Feature work, migrations, chat changes | Starts without Dev data. V2 document runs do not execute. |
| `dev` | Checking a page against real Dev data | Every change is visible to the team. Chat runs on the Dev cloud host, not on local host code. Needs a firewall rule. |

## 2. Check the tools

```
node -v
docker info --format "{{.ServerVersion}}"
az account show --subscription MSS-DevTest --query "{name:name, user:user.name}"
git status -sb
```

- Node must be 24 or later.
- Docker Desktop must be running. `npm run dev` uses it for Redis and Dapr.
- If the `az` command fails, the user runs `az login`. Reading the settings needs access to `app-scrum-dev` in `rg-scrum-dev`. If access is missing, the user asks the team for the shared `.env`; then set the values in step 4 by hand.
- Stay on the current branch unless the user asks for another one.

## 3. Install

```
npm install
```

## 4. Build `.env`

```
node .cursor/skills/apex-local-setup/scripts/sync-env.mjs --db local --dry-run
node .cursor/skills/apex-local-setup/scripts/sync-env.mjs --db local
```

Use `--db dev` for the Dev database. Run the same command to switch later.

The script fills missing keys from Dev and keeps existing values. Add `--refresh` to replace existing values, for example after a secret is rotated. It copies the old file to `~/.apex-env-backups/`, which also contains secrets.

It always sets these values:

| Key | `local` | `dev` |
|---|---|---|
| `PORT` | `3001` | `3001` |
| `AZURE_REDIRECT_URL` | `http://localhost:3001/auth/callback` | same |
| `APEX_CALLBACK_URL` | `http://localhost:3001` | same |
| `BACKGROUND_JOBS_MODE` | `off` | `off` |
| `GROUNDING_MAINTENANCE_MODE` | `disk-only` | `disk-only` |
| `DATABASE_URL` | local Postgres | Dev |
| `AI_RUNS_INTERACTIVE_DISPATCH_URL` | `http://127.0.0.1:8080` | Dev cloud host |
| `REDIS_URL` | `redis://127.0.0.1:6379` | not set |
| `AI_RUNS_DISPATCH_PUBLISHER` | `noop` | not set |
| `AI_ORCHESTRATOR_ENABLED` | not set | `false` |

The copied `ADO_PAT` belongs to the Dev site. Suggest that the user replaces it with a personal token (Azure DevOps > User settings > Personal access tokens; Work Items read and write, Code read, Project and Team read), so changes show the right author. The user pastes it into `.env`, not into the chat. `--refresh` keeps it.

If the script reports that Azure DevOps rejected `ADO_PAT`, a new token is required, because no projects load without it.

`app-scrum-dev` does not have `MAXVIEW_MCP_*`. On a fresh clone, if the user uses Agent Home on the MaxView project, ask them to add `MAXVIEW_MCP_BASE_URL` and either `MAXVIEW_MCP_USERNAME` + `MAXVIEW_MCP_PASSWORD` or `MAXVIEW_MCP_TOKEN` (plus `MAXVIEW_MCP_INSECURE_TLS=true` for a local self-signed MaxView) to `.env` from the team's shared `.env`.

## 5. Prepare the database

### `local`

If no Postgres listens on port 5432, start one:

```
docker run -d --name apex-postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=aipilot -p 5432:5432 -v apex-postgres-data:/var/lib/postgresql/data postgres:16
```

Then run step 4 with `--local-database-url postgresql://postgres:postgres@localhost:5432/aipilot`.

Before you migrate, confirm that the script reported `Database: local`. Then:

```
npm run migrate:local:up
```

### `dev`

Do not migrate. If the connection times out, the public IP is probably not allowed. It can change from day to day. Get it from `https://api.ipify.org`, then ask the user before you add a rule for that one address.

Azure CLI argument names differ by version. Check `az postgres flexible-server firewall-rule create --help` first:

- With `--rule-name`: `--name psql-scrum-eus2 --rule-name <rule>`
- With `--server-name`: `--server-name psql-scrum-eus2 --name <rule>`

```
az postgres flexible-server firewall-rule create --subscription MSS-DevTest -g rg-scrum-dev <names> --start-ip-address <ip> --end-ip-address <ip>
```

Name the rule `temp-local-apex-<user>`. Reuse that name when the IP changes, and offer to delete the rule when the user stops.

## 6. Start

Check that ports 3000, 3001, and 8080 are free. Then run this in the background:

```
npm run dev
```

The first start can take a few minutes. On `dev`, the `orchestrator` process exits with code 0. That is correct.

## 7. Verify

| Check | Expected |
|---|---|
| `http://localhost:3001/api/health` | `"healthy":true` |
| `http://localhost:3001/api/health/db` | Healthy |
| `http://localhost:3000` | HTTP 200 |
| API log | `BACKGROUND_JOBS_MODE=off` |
| Interactive log | `InteractiveActorHostStarted` |

Then ask the user to open `http://localhost:3000` and sign in. The login page also has test personas. On `dev`, use Azure AD sign-in, because a persona adds a user row to the shared database.

After sign-in, the home page must list projects. The health checks do not test Azure DevOps. If the page shows `Could not load projects`, check the API log for `401` and replace `ADO_PAT`.

For `local`, send one message in Ask Apex (Apex menu > Ask Apex) to check chat. Do not claim that chat works from the health checks alone. While the `ai-runs-interactive` flag is off, chat runs in the API process, so this message does not test the interactive host on port 8080.

## 8. Stop

Stop `npm run dev` with Ctrl+C, and check that ports 3000, 3001, and 8080 are free. Then:

```
docker stop apex-redis apex-dapr-sidecar apex-dapr-placement apex-dapr-scheduler
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Docker is not running` | Start Docker Desktop, wait for `docker info`, then start again. |
| `APEX_CALLBACK_URL is required` | Run step 4. |
| Database timeout on `dev` | Do the firewall step again. The IP probably changed. |
| `AADSTS50011` at sign-in | The app registration needs `http://localhost:3001/auth/callback` as a redirect URI. Ask its owner. |
| A password in `.env` is cut short | `dotenv` stops at `#`. Put the value in single quotes. |
| Sign-in goes to the Dev site | `AZURE_REDIRECT_URL` has the Dev value. Run step 4. |
| A background job must run for a test | Use `local`, remove `BACKGROUND_JOBS_MODE`, and tell the user that some jobs change real Azure DevOps items. |
| `[mcp/maxview] Mounted at /mcp/maxview (configured=false)` | `app-scrum-dev` does not have `MAXVIEW_MCP_*`. Add `MAXVIEW_MCP_BASE_URL` and `MAXVIEW_MCP_USERNAME`/`MAXVIEW_MCP_PASSWORD` (or `MAXVIEW_MCP_TOKEN`) to `.env`, then restart Apex. |

## Maintenance

Update this skill in the same PR when the PR changes any of these:

- A required local env key in `.env.example`, especially a key that `app-scrum-dev` does not have.
- A `package.json` script this skill calls, the Node version, ports 3000, 3001, 5432 or 8080, or a Docker service in `scripts/dev/`.
- A background job that acts on shared data, or the `BACKGROUND_JOBS_MODE` rule.

Then re-run the local verify steps in Step 7. Do not claim a new local path works from health checks alone.
