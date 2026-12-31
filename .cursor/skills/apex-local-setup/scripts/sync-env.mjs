#!/usr/bin/env node
// Builds the local .env from the Dev App Service settings. Never prints values.
//
//   node .cursor/skills/apex-local-setup/scripts/sync-env.mjs --db local|dev
//     --refresh                     replace existing values with the Dev values
//     --local-database-url <url>    local Postgres URL, when no env file has one
//     --dry-run                     show key names only, write nothing
//
// Run from the repo root after `npm install` and `az login`.

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const SUBSCRIPTION = 'MSS-DevTest';
const RESOURCE_GROUP = 'rg-scrum-dev';
const APP_NAME = 'app-scrum-dev';
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// Hosting settings, and settings that would make local Apex act as the Dev site.
const NEVER_COPY = [
  /^(WEBSITES?|SCM|GIT_CONFIG|LT|REDIS)_/,
  /^(NODE_ENV|APEX_URL|ENABLE_ORYX_BUILD|APEX_CONTAINER_RECYCLE)$/,
  /^(APPLICATIONINSIGHTS_CONNECTION_STRING|TEAMS_BOT_APP_ID|TEAMS_BOT_APP_PASSWORD)$/,
];

// Developers replace these with their own, so --refresh keeps them.
const PERSONAL = new Set(['ADO_PAT']);

const ALWAYS = {
  PORT: '3001',
  AZURE_REDIRECT_URL: 'http://localhost:3001/auth/callback',
  APEX_CALLBACK_URL: 'http://localhost:3001',
  GROUNDING_MAINTENANCE_MODE: 'disk-only',
  // Some jobs change real Azure DevOps items, whichever database is used.
  BACKGROUND_JOBS_MODE: 'off',
};

// null removes the key.
const BY_DATABASE = {
  local: {
    REDIS_URL: 'redis://127.0.0.1:6379',
    AI_RUNS_INTERACTIVE_DISPATCH_URL: 'http://127.0.0.1:8080',
    AI_RUNS_DISPATCH_PUBLISHER: 'noop',
    AI_ORCHESTRATOR_ENABLED: null,
  },
  // The orchestrator claims shared outbox rows and, in local mode, marks
  // document runs as sent without sending them. It must stay off on Dev data.
  dev: {
    AI_ORCHESTRATOR_ENABLED: 'false',
    REDIS_URL: null,
    AI_RUNS_DISPATCH_PUBLISHER: null,
  },
};

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

const { values: args } = parseArgs({
  options: {
    db: { type: 'string' },
    refresh: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    'local-database-url': { type: 'string' },
  },
});
if (!Object.hasOwn(BY_DATABASE, args.db ?? '')) fail('Pass --db local or --db dev.');

const root = process.cwd();
if (!fs.existsSync(path.join(root, 'scripts/dev/run-interactive-host.mjs'))) {
  fail('Run this from the Apex repo root.');
}

let dotenv;
try {
  dotenv = createRequire(path.join(root, 'package.json'))('dotenv');
} catch {
  fail('Run `npm install` first.');
}

const envFile = path.join(root, '.env');
const envLocalFile = path.join(root, '.env.local');
const readText = (file) =>
  fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : '';

function isLocalUrl(value) {
  try {
    return LOCAL_HOSTS.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

function readDevSettings() {
  try {
    const output = execSync(
      `az webapp config appsettings list --subscription ${SUBSCRIPTION} -g ${RESOURCE_GROUP} -n ${APP_NAME} -o json`,
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 }
    );
    return Object.fromEntries(JSON.parse(output).map(({ name, value }) => [name, value ?? '']));
  } catch (error) {
    const reason = String(error.stderr ?? error.message).trim().split('\n')[0];
    return fail(`Cannot read ${APP_NAME} settings. Run \`az login\` and check your access. ${reason}`);
  }
}

// dotenv cuts an unquoted value at '#', so quote anything that is not plain.
function formatLine(key, value) {
  const candidates = [value, `'${value}'`, `\`${value}\``, `"${value}"`];
  const line = candidates
    .map((candidate) => `${key}=${candidate}`)
    .find((candidate) => dotenv.parse(candidate)[key] === value);
  return line ?? fail(`Cannot write ${key} in .env format. Set it by hand.`);
}

const currentText = readText(envFile);
const current = dotenv.parse(currentText);
const currentLocal = dotenv.parse(readText(envLocalFile));
const dev = readDevSettings();

const localDatabaseUrl =
  args['local-database-url'] ??
  [currentLocal.DATABASE_URL, current.DATABASE_URL].find((url) => url && isLocalUrl(url));
if (args['local-database-url'] && !isLocalUrl(args['local-database-url'])) {
  fail('--local-database-url must point to localhost.');
}
if (args.db === 'local' && !localDatabaseUrl) {
  fail('No local DATABASE_URL found. Pass --local-database-url.');
}
if (args.db === 'dev' && !dev.DATABASE_URL) fail(`${APP_NAME} has no DATABASE_URL.`);

const next = { ...current };
for (const [key, value] of Object.entries(dev)) {
  if (NEVER_COPY.some((pattern) => pattern.test(key))) {
    if (next[key] === value) delete next[key];
  } else if (value && (!next[key] || (args.refresh && !PERSONAL.has(key)))) {
    next[key] = value;
  }
}
const managed = {
  // The cloud host can reach Dev data only, so each database needs its own URL.
  AI_RUNS_INTERACTIVE_DISPATCH_URL: dev.AI_RUNS_INTERACTIVE_DISPATCH_URL ?? null,
  ...ALWAYS,
  ...BY_DATABASE[args.db],
  DATABASE_URL: args.db === 'dev' ? dev.DATABASE_URL : localDatabaseUrl,
};
for (const [key, value] of Object.entries(managed)) {
  if (value === null) delete next[key];
  else next[key] = value;
}

const names = (keys) => (keys.length ? keys.sort().join(', ') : 'none');
const keys = Object.keys(next);
console.log(`Database: ${args.db}`);
console.log(`Added: ${names(keys.filter((key) => !(key in current)))}`);
console.log(
  `Changed: ${names(keys.filter((key) => key in current && current[key] !== next[key]))}`
);
console.log(`Removed: ${names(Object.keys(current).filter((key) => !(key in next)))}`);

if (args.db === 'dev' && currentLocal.DATABASE_URL && !isLocalUrl(currentLocal.DATABASE_URL)) {
  console.warn(
    'WARNING: .env.local DATABASE_URL is not local, so `npm run migrate:local:*` changes a shared database. Point it to localhost.'
  );
}

// The health endpoints do not test the PAT, and without it no project loads.
if (next.ADO_ORG && next.ADO_PAT && (next.ADO_AUTH_MODE || 'pat') === 'pat') {
  const org = next.ADO_ORG.startsWith('http')
    ? next.ADO_ORG.replace(/\/+$/, '')
    : `https://dev.azure.com/${next.ADO_ORG}`;
  try {
    const { status } = await fetch(`${org}/_apis/projects?api-version=7.0`, {
      headers: { Authorization: `Basic ${Buffer.from(`:${next.ADO_PAT}`).toString('base64')}` },
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    if (status === 200) console.log('ADO_PAT: accepted by Azure DevOps');
    else console.warn(`WARNING: Azure DevOps rejected ADO_PAT (HTTP ${status}). Set a personal token in .env.`);
  } catch (error) {
    console.warn(`WARNING: Could not check ADO_PAT: ${error.message}`);
  }
}

// app-scrum-dev does not carry MAXVIEW_MCP_*; Agent Home on MaxView needs them when maxview-mcp is enabled.
const hasMaxviewMcp =
  Boolean(next.MAXVIEW_MCP_BASE_URL) &&
  (Boolean(next.MAXVIEW_MCP_TOKEN) ||
    (Boolean(next.MAXVIEW_MCP_USERNAME) && Boolean(next.MAXVIEW_MCP_PASSWORD)));
if (!hasMaxviewMcp) {
  console.warn(
    'WARNING: MAXVIEW_MCP_* is not set (app-scrum-dev does not have these keys). Agent Home on MaxView needs MAXVIEW_MCP_BASE_URL plus MAXVIEW_MCP_USERNAME/MAXVIEW_MCP_PASSWORD (or MAXVIEW_MCP_TOKEN) in .env.'
  );
}

// Keep comments and order; replace each key once and append new keys.
const written = new Set();
const lines = currentText.split(/\r?\n/).flatMap((line) => {
  const key = /^\s*(?:export\s+)?([\w.-]+)\s*=/.exec(line)?.[1];
  if (!key) return [line];
  if (!(key in next) || written.has(key)) return [];
  written.add(key);
  return [formatLine(key, next[key])];
});
while (lines.at(-1) === '') lines.pop();
for (const key of keys) if (!written.has(key)) lines.push(formatLine(key, next[key]));
const text = `${lines.join('\n')}\n`;

const parsed = dotenv.parse(text);
const broken = [...new Set([...keys, ...Object.keys(parsed)])].filter(
  (key) => parsed[key] !== next[key]
);
if (broken.length) fail(`.env not written. These keys do not read back correctly: ${names(broken)}`);

if (args['dry-run']) {
  console.log('Dry run: nothing written.');
  process.exit(0);
}

const backupDir = path.join(os.homedir(), '.apex-env-backups');
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backup = (file) => {
  if (!fs.existsSync(file)) return;
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const target = path.join(backupDir, `${path.basename(file)}.${stamp}`);
  fs.copyFileSync(file, target);
  console.log(`Backup: ${target}`);
};

backup(envFile);
fs.writeFileSync(envFile, text, { mode: 0o600 });
console.log('Wrote .env');

// `npm run migrate:local:*` reads .env.local.
if (args.db === 'local' && currentLocal.DATABASE_URL !== localDatabaseUrl) {
  backup(envLocalFile);
  const line = formatLine('DATABASE_URL', localDatabaseUrl);
  const localText = readText(envLocalFile);
  const pattern = /^DATABASE_URL=.*$/m;
  fs.writeFileSync(
    envLocalFile,
    pattern.test(localText)
      ? localText.replace(pattern, () => line)
      : `${localText}${localText && !localText.endsWith('\n') ? '\n' : ''}${line}\n`,
    { mode: 0o600 }
  );
  console.log('Set DATABASE_URL in .env.local');
}
