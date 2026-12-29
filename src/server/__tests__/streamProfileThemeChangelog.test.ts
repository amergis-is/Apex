import fs from 'fs';
import path from 'path';
import { readValidChangelogEntries, resetChangelogCache } from '../services/changelogService';

describe('Stream profile theme — changelog and migration (AC-7)', () => {
  beforeEach(() => {
    resetChangelogCache();
  });

  it('documents Stream in the top changelog feature entry', () => {
    const entries = readValidChangelogEntries();
    const top = entries[0];
    expect(top.version).toBe('1.46.0');

    const streamChange = top.changes.find(
      (change) =>
        change.type === 'feature' &&
        /stream/i.test(change.description) &&
        /theme/i.test(change.description),
    );
    expect(streamChange).toBeDefined();
    expect(streamChange!.description).not.toMatch(/spotify/i);
  });

  it('includes the matching changelog-sync SQL migration for 1.46.0', () => {
    const migrationPath = path.resolve(
      process.cwd(),
      'migrations',
      '20261229151955_sync-changelog-version-1-46-0.sql',
    );
    expect(fs.existsSync(migrationPath)).toBe(true);

    const sql = fs.readFileSync(migrationPath, 'utf8');
    expect(sql).toContain("'current_changelog_version'");
    expect(sql).toContain("'1.46.0'");
    expect(sql).toContain("'1.45.0'");
  });
});