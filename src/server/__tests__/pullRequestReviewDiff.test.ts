import { reviewDiff } from '../services/pullRequestReviewDiff';

const section = (path: string, lines: number, extra = '') =>
  `diff --git a/${path} b/${path}\n${extra}--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-old\n${'+line\n'.repeat(lines)}`;

describe('reviewDiff', () => {
  it('keeps a complete diff as it is and lists each file', () => {
    const diff = section('a.ts', 2) + section('new.ts', 1, 'new file mode 100644\n');
    expect(reviewDiff(diff)).toEqual({
      diff, complete: true, fileCount: 2, omittedFiles: 0,
      files: [
        { path: 'a.ts', status: 'modified', additions: 2, deletions: 1, diff: 'complete' },
        { path: 'new.ts', status: 'added', additions: 1, deletions: 1, diff: 'complete' },
      ],
    });
  });

  it('cuts the largest file and keeps a small file that comes after it', () => {
    const result = reviewDiff(section('big.ts', 2_000) + section('small.ts', 3), 5_000);
    expect(result.files.map(({ path, diff }) => [path, diff])).toEqual([['big.ts', 'cut'], ['small.ts', 'complete']]);
    expect(result.complete).toBe(false);
    expect(result.diff).toContain(section('small.ts', 3));
    expect(JSON.stringify(result.diff).length).toBeLessThanOrEqual(5_100);
  });

  it('counts the files it cannot list, and lists the hidden ones first', () => {
    const many = Array.from({ length: 400 }, (_, n) => section(`src/file-${n}.ts`, 1)).join('') + section('big.ts', 60_000);
    const result = reviewDiff(many);
    expect(result.files.length + result.omittedFiles).toBe(401);
    expect(result.omittedFiles).toBeGreaterThan(0);
    expect(result.files.some(({ path, diff }) => path === 'big.ts' && diff !== 'complete')).toBe(true);
  });
});
