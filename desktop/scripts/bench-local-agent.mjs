#!/usr/bin/env node
// Times each step of a local @cursor/sdk turn so we can see where the seconds go.
//
// Usage (from repo root):
//   node desktop/scripts/bench-local-agent.mjs --list
//   node desktop/scripts/bench-local-agent.mjs --models composer-2.5,claude-sonnet-4-5 --runs 2
//   node desktop/scripts/bench-local-agent.mjs --models composer-2.5 --cwd . --prompt "List the top-level folders."
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function parseArgs(argv) {
  const args = { list: false, models: ['composer-2.5'], runs: 1, cwd: null, prompts: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--list') args.list = true;
    else if (a === '--models') args.models = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--runs') args.runs = Number(argv[++i]) || 1;
    else if (a === '--cwd') args.cwd = path.resolve(argv[++i]);
    else if (a === '--prompt') args.prompts.push(argv[++i]);
  }
  if (args.prompts.length === 0) {
    args.prompts = ['Reply with the single word OK.', 'helo'];
  }
  return args;
}

function loadApiKey() {
  const fromEnv = process.env.CURSOR_API_KEY?.trim();
  if (fromEnv) return fromEnv;
  for (const name of ['.env.local', '.env']) {
    const p = path.join(repoRoot, name);
    if (!fs.existsSync(p)) continue;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = /^\s*CURSOR_API_KEY\s*=\s*(.+)$/.exec(line);
      if (m) {
        const val = m[1].trim().replace(/^['"]|['"]$/g, '');
        if (val) return val;
      }
    }
  }
  return undefined;
}

const ms = (start) => Math.round(performance.now() - start);

async function timeTurn(agent, prompt, model) {
  const t0 = performance.now();
  const marks = { sendMs: null, firstEventMs: null, firstThinkingMs: null, firstTokenMs: null, totalMs: null };
  const eventTypes = new Set();
  let text = '';

  const run = await agent.send(prompt, { model: { id: model } });
  marks.sendMs = ms(t0);

  if (run.supports('stream')) {
    for await (const ev of run.stream()) {
      const type = typeof ev.type === 'string' ? ev.type : 'unknown';
      eventTypes.add(type);
      if (marks.firstEventMs === null) marks.firstEventMs = ms(t0);
      if (type === 'thinking' && marks.firstThinkingMs === null) marks.firstThinkingMs = ms(t0);
      if (type === 'assistant') {
        const blocks = Array.isArray(ev.message?.content) ? ev.message.content : [];
        for (const b of blocks) {
          if (b.type === 'text' && typeof b.text === 'string' && b.text.length > 0) {
            if (marks.firstTokenMs === null) marks.firstTokenMs = ms(t0);
            text += b.text;
          }
        }
      }
    }
  }
  const result = await run.wait();
  marks.totalMs = ms(t0);
  return {
    ...marks,
    status: result.status,
    error: result.error?.message,
    chars: (text || result.result || '').length,
    eventTypes: [...eventTypes].join(','),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apiKey = loadApiKey();
  if (!apiKey) {
    console.error('CURSOR_API_KEY not found in env, .env.local, or .env.');
    process.exit(1);
  }
  process.env.CURSOR_API_KEY = apiKey;

  const tImport = performance.now();
  const { Agent, Cursor } = await import('@cursor/sdk');
  console.log(`sdk import: ${ms(tImport)} ms`);

  if (args.list) {
    const tList = performance.now();
    const models = await Cursor.models.list();
    console.log(`models.list: ${ms(tList)} ms`);
    for (const m of models ?? []) console.log(`  ${m.id}${m.displayName ? `  (${m.displayName})` : ''}`);
    return;
  }

  const workspaceDir = args.cwd ?? fs.mkdtempSync(path.join(os.tmpdir(), 'apex-bench-'));
  console.log(`workspace: ${workspaceDir}`);
  const rows = [];

  for (const model of args.models) {
    for (let r = 1; r <= args.runs; r += 1) {
      const tCreate = performance.now();
      let agent;
      try {
        agent = await Agent.create({
          model: { id: model },
          apiKey,
          local: { cwd: workspaceDir, settingSources: [] },
        });
      } catch (error) {
        rows.push({ model, run: r, turn: 'create', error: error instanceof Error ? error.message : String(error) });
        continue;
      }
      const createMs = ms(tCreate);

      for (let i = 0; i < args.prompts.length; i += 1) {
        const prompt = args.prompts[i];
        try {
          const t = await timeTurn(agent, prompt, model);
          rows.push({
            model,
            run: r,
            turn: i === 0 ? 'cold' : `warm${i}`,
            prompt: prompt.slice(0, 30),
            createMs: i === 0 ? createMs : 0,
            ...t,
          });
        } catch (error) {
          rows.push({ model, run: r, turn: i === 0 ? 'cold' : `warm${i}`, error: error instanceof Error ? error.message : String(error) });
        }
        console.log(JSON.stringify(rows[rows.length - 1]));
      }
      await agent[Symbol.asyncDispose]().catch(() => {});
    }
  }

  console.log('\nSummary (ms):');
  console.table(
    rows.map((r) => ({
      model: r.model,
      run: r.run,
      turn: r.turn,
      create: r.createMs,
      send: r.sendMs,
      firstEvent: r.firstEventMs,
      firstThinking: r.firstThinkingMs,
      firstToken: r.firstTokenMs,
      total: r.totalMs,
      status: r.status ?? 'error',
      error: r.error ? r.error.slice(0, 60) : '',
    })),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
