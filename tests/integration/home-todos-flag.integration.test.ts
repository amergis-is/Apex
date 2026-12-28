/**
 * Verifies the home-todos feature flag seed on a scratch database.
 */
import fs from 'fs';
import path from 'path';
import pg from 'pg';
import { createScratchDatabase, type ScratchDatabase } from './support/scratch-db';

const REPO_ROOT = path.resolve(__dirname, '../..');
const MIGRATION = path.join(REPO_ROOT, 'migrations/20261228120100_seed_home_todos_flag.sql');
const FLAG_KEY = 'home-todos';

function upMigrationSql(): string {
  const sql = fs.readFileSync(MIGRATION, 'utf8');
  const downAt = sql.indexOf('-- Down Migration');
  expect(downAt).toBeGreaterThan(-1);
  return sql.slice(0, downAt);
}

describe('home-todos flag seed', () => {
  let scratch: ScratchDatabase;

  beforeAll(async () => {
    scratch = await createScratchDatabase('hometodosflag');
  }, 600_000);

  afterAll(async () => {
    if (scratch) await scratch.drop();
  });

  it('seeds active, default-off, not cleanup-ready', async () => {
    const client = new pg.Client({ connectionString: scratch.connectionString });
    await client.connect();
    try {
      await client.query('DELETE FROM feature_flags WHERE key = $1', [FLAG_KEY]);
      await client.query(upMigrationSql());
      const { rows } = await client.query<{
        key: string;
        enabled: boolean;
        lifecycle: string;
        cleanup_ready: boolean;
      }>(
        'SELECT key, enabled, lifecycle, cleanup_ready FROM feature_flags WHERE key = $1',
        [FLAG_KEY],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].enabled).toBe(false);
      expect(rows[0].lifecycle).toBe('active');
      expect(rows[0].cleanup_ready).toBe(false);
    } finally {
      await client.end();
    }
  });
});