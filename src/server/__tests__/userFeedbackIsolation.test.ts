import fs from 'fs';
import path from 'path';

/**
 * User feedback is separate from the Apex Backlog. Only the feedback files and
 * the schema may name the feedback tables or the feedback service.
 */
const SERVER_ROOT = path.resolve(__dirname, '..');

const ALLOWED = new Set([
  'db/schema.ts',
  'services/userFeedbackService.ts',
  'routes/userFeedback.ts',
  'routes/userFeedbackAdmin.ts',
  'routes/platformAdmin.ts',
  'index.ts',
]);

function listSourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : listSourceFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

describe('user feedback isolation', () => {
  it('is referenced only by the feedback files, the schema, and the two mount points', () => {
    const pattern = /user_feedback|userFeedback|UserFeedback/;
    const offenders = listSourceFiles(SERVER_ROOT)
      .map((file) => path.relative(SERVER_ROOT, file).split(path.sep).join('/'))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) => pattern.test(fs.readFileSync(path.join(SERVER_ROOT, rel), 'utf8')));

    expect(offenders).toEqual([]);
  });

  it('does not import the backlog or feature-request services', () => {
    const files = [
      'services/userFeedbackService.ts',
      'routes/userFeedback.ts',
      'routes/userFeedbackAdmin.ts',
    ];
    for (const rel of files) {
      const source = fs.readFileSync(path.join(SERVER_ROOT, rel), 'utf8');
      const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      expect(withoutComments).not.toMatch(/featureRequest|backlog|azureDevOps/i);
    }
  });
});
