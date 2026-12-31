/** Hourly split of the Cursor bill over Apex runs, against the real price catalog and tables. */
import pg from 'pg';
import { createScratchDatabase, type ScratchDatabase } from './support/scratch-db';

let scratch: ScratchDatabase;
let client: pg.Client;
let pool: pg.Pool;
let allocation: typeof import('../../src/server/services/aiCostAllocationService');
let log: jest.SpyInstance;

const HOUR = 3_600_000;
const hour = new Date(Math.floor(Date.now() / HOUR) * HOUR - HOUR);
const at = (minutes: number) => new Date(hour.getTime() + minutes * 60_000).toISOString();

beforeAll(async () => {
  scratch = await createScratchDatabase('costallocation');
  process.env.DATABASE_URL = scratch.connectionString;
  delete process.env.CURSOR_SERVICE_ACCOUNT_ID;
  /* eslint-disable @typescript-eslint/no-require-imports -- bind the pool to the scratch database */
  allocation = require('../../src/server/services/aiCostAllocationService');
  pool = require('../../src/server/db').default;
  /* eslint-enable @typescript-eslint/no-require-imports */
  client = new pg.Client({ connectionString: scratch.connectionString });
  await client.connect();
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
}, 600_000);

afterAll(async () => {
  log?.mockRestore();
  await client?.end();
  await pool?.end();
  await scratch?.drop();
});

beforeEach(async () => {
  await client.query('DELETE FROM ai_usage_events');
  await client.query('DELETE FROM cursor_usage_events');
});

interface Tokens { input?: number; output?: number; cacheRead?: number; cacheWrite?: number }

async function usage(name: string, model: string, tokens: Tokens, createdAt = at(10)) {
  await client.query(`INSERT INTO ai_usage_events
    (provider,model_id,feature,project,run_id,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,created_at)
    VALUES ('cursor',$1,'chat','Cost',$2,$3,$4,$5,$6,$7)`,
  [model, name, tokens.input ?? 0, tokens.output ?? 0, tokens.cacheRead ?? 0, tokens.cacheWrite ?? 0, createdAt]);
}

async function bill(cents: string, ts = at(5), ingestedAt = new Date().toISOString()) {
  await client.query(`INSERT INTO cursor_usage_events(ts,model,is_headless,charged_cents,ingested_at)
    VALUES ($1,'billing-name',true,$2,$3)`, [ts, cents, ingestedAt]);
}

async function costs(): Promise<Record<string, number>> {
  const { rows } = await client.query('SELECT run_id, cost_usd FROM ai_usage_events');
  return Object.fromEntries(rows.map((row) => [row.run_id, Number(row.cost_usd)]));
}
const total = async () => Number((await client.query('SELECT SUM(cost_usd) AS total FROM ai_usage_events')).rows[0].total);

it('splits the hour by estimated price, so cheap cache reads and costly output differ', async () => {
  // Raw input and output tokens are 100,000 for both, which gave each run half of the bill.
  await usage('cache', 'claude-sonnet-4-6', { input: 100_000, cacheRead: 1_000_000 });
  await usage('output', 'claude-sonnet-4-6', { output: 100_000 });
  await bill('1050');
  await allocation.runCostAllocation();
  // $0.30 input + $0.30 cache reads against $1.50 output.
  expect(await costs()).toEqual({ cache: 3, output: 7.5 });
});

it('uses the price of each model', async () => {
  await usage('opus', 'claude-opus-4-6', { input: 100_000 });
  await usage('composer', 'composer-2', { input: 100_000 });
  await bill('1600');
  await allocation.runCostAllocation();
  expect(await costs()).toEqual({ opus: 15, composer: 1 });
});

it('counts cache writes', async () => {
  await usage('write', 'claude-sonnet-4-6', { cacheWrite: 100_000 });
  await usage('read', 'claude-sonnet-4-6', { cacheRead: 100_000 });
  await bill('405');
  await allocation.runCostAllocation();
  expect(await costs()).toEqual({ write: 3.75, read: 0.3 });
});

it('uses the average stored price for a model with no price, and counts those events', async () => {
  await usage('priced', 'claude-sonnet-4-6', { input: 100_000 });
  await usage('unpriced-input', 'new-model', { input: 100_000 });
  await usage('unpriced-output', 'new-model', { output: 100_000 });
  await bill('1000');
  expect(await allocation.runCostAllocation()).toMatchObject({ events: 3, missingPriceEvents: 2 });
  const shares = await costs();
  const { rows: [mean] } = await client.query(`SELECT avg(input_price_per_mtok)::float AS input, avg(output_price_per_mtok)::float AS output
    FROM ai_pricing WHERE provider='cursor'`);
  const sum = 3 + mean.input + mean.output;
  expect(shares.priced).toBeCloseTo(30 / sum, 6);
  expect(shares['unpriced-output'] / shares['unpriced-input']).toBeCloseTo(mean.output / mean.input, 4);
  expect(await total()).toBe(10);
});

it('splits by tokens when no price is stored, and evenly when there are no tokens', async () => {
  await client.query('BEGIN');
  const { rows: saved } = await client.query(`SELECT * FROM ai_pricing WHERE provider='cursor'`);
  await client.query(`DELETE FROM ai_pricing WHERE provider='cursor'`);
  await client.query('COMMIT');
  try {
    await usage('one', 'new-model', { input: 10, cacheRead: 20 });
    await usage('two', 'new-model', { output: 10 });
    await bill('400');
    await allocation.runCostAllocation();
    expect(await costs()).toEqual({ one: 3, two: 1 });
    await client.query('UPDATE ai_usage_events SET input_tokens=0, output_tokens=0, cache_read_tokens=0');
    await allocation.runCostAllocation();
    expect(await costs()).toEqual({ one: 2, two: 2 });
  } finally {
    for (const row of saved) {
      await client.query(`INSERT INTO ai_pricing SELECT * FROM jsonb_populate_record(NULL::ai_pricing, $1)`, [JSON.stringify(row)]);
    }
  }
});

it('keeps the exact bill when the shares do not divide evenly', async () => {
  for (let index = 0; index < 7; index += 1) await usage(`run-${index}`, 'composer-2', { input: 1000 + index });
  await bill('333.33');
  await bill('0.01');
  await allocation.runCostAllocation();
  expect(await total()).toBe(3.3334);
});

it('keeps the whole bill of an hour when part of it arrived earlier', async () => {
  await usage('run', 'composer-2', { input: 1000 });
  await bill('500', at(5), new Date(Date.now() - 4 * HOUR).toISOString());
  await bill('100', at(6));
  await allocation.runCostAllocation();
  expect(await costs()).toEqual({ run: 6 });
});

it('gives a run on the hour to one hour only, and leaves settled hours alone', async () => {
  const next = new Date(hour.getTime() + HOUR);
  await usage('first', 'composer-2', { input: 1000 });
  await usage('boundary', 'composer-2', { input: 1000 }, next.toISOString());
  await bill('200');
  await bill('300', new Date(next.getTime() + 1000).toISOString());
  await usage('old', 'composer-2', { input: 1000 }, new Date(hour.getTime() - 24 * HOUR).toISOString());
  await client.query(`UPDATE ai_usage_events SET cost_usd=42, cost_source='allocated' WHERE run_id='old'`);
  await bill('900', new Date(hour.getTime() - 24 * HOUR).toISOString(), new Date(Date.now() - 23 * HOUR).toISOString());
  await allocation.runCostAllocation();
  expect(await costs()).toEqual({ first: 2, boundary: 3, old: 42 });
});
