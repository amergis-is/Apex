/**
 * Fits a pull request diff into a bounded review input and lists every changed file.
 *
 * A reviewer that sees only the first part of a diff reports the rest as missing. The file list says
 * what changed and which files the diff does not show in full, so absence from the diff is explained.
 */
const DIFF_MAX_CHARS = 64_000;
const FILE_LIST_MAX_CHARS = 20_000;
/** A smaller part of a cut file does not help a reviewer. */
const MIN_CUT_CHARS = 1_000;

export interface ReviewFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  /** Whether the diff holds all, part, or none of the changes to this file. */
  diff: 'complete' | 'cut' | 'missing';
}

export interface ReviewFileList {
  files: ReviewFile[];
  /** Files left out of the list because the list itself is too long. */
  omittedFiles: number;
}

export interface ReviewDiff extends ReviewFileList {
  diff: string;
  complete: boolean;
  fileCount: number;
}

/** The response is JSON, so quotes and line breaks take more room than in the raw text. */
function jsonLength(text: string): number {
  return JSON.stringify(text).length;
}

function describeSection(section: string): Omit<ReviewFile, 'diff'> {
  const bodyAt = section.search(/^@@ /m);
  const header = bodyAt >= 0 ? section.slice(0, bodyAt) : section;
  const body = bodyAt >= 0 ? section.slice(bodyAt) : '';
  const path = /^\+\+\+ "?b\/(.+?)"?\t?$/m.exec(header)?.[1]
    ?? /^--- "?a\/(.+?)"?\t?$/m.exec(header)?.[1]
    ?? /^rename to (.+)$/m.exec(header)?.[1]
    ?? /^diff --git .* "?b\/(.+?)"?$/m.exec(header)?.[1]
    ?? '';
  const status = /^new file mode/m.test(header) ? 'added'
    : /^deleted file mode/m.test(header) ? 'removed'
      : /^rename from/m.test(header) ? 'renamed'
        : 'modified';
  return {
    path, status,
    additions: (body.match(/^\+/gm) ?? []).length,
    deletions: (body.match(/^-/gm) ?? []).length,
  };
}

function boundedList(files: ReviewFile[]): ReviewFileList {
  let used = 0;
  // Files the diff does not show in full come first, because only the list tells about them.
  const ordered = [...files].sort((a, b) => Number(a.diff === 'complete') - Number(b.diff === 'complete'));
  const kept = new Set<ReviewFile>();
  for (const file of ordered) {
    used += JSON.stringify(file, null, 2).length + 40;
    if (used > FILE_LIST_MAX_CHARS) break;
    kept.add(file);
  }
  return { files: files.filter((file) => kept.has(file)), omittedFiles: files.length - kept.size };
}

export function fileListFromApi(files: ReviewFile[]): ReviewFileList {
  return boundedList(files);
}

/** Keeps whole files, smallest first, so one large file does not push the others out. */
export function reviewDiff(diff: string, maxChars = DIFF_MAX_CHARS): ReviewDiff {
  const sections = diff.split(/^(?=diff --git )/m).filter((section) => section.startsWith('diff --git '));
  const shown = new Map<number, { text: string; state: 'complete' | 'cut' }>();
  let left = maxChars;
  const bySize = sections.map((text, index) => ({ text, index, size: jsonLength(text) })).sort((a, b) => a.size - b.size);
  for (const { text, index, size } of bySize) {
    if (size <= left) {
      shown.set(index, { text, state: 'complete' });
      left -= size;
      continue;
    }
    if (left >= MIN_CUT_CHARS) {
      const marker = '\n[The diff of this file is cut here.]\n';
      const ratio = text.length / size;
      const cut = text.slice(0, Math.floor((left - marker.length) * ratio * 0.9));
      shown.set(index, { text: `${cut.slice(0, cut.lastIndexOf('\n') + 1 || cut.length)}${marker}`, state: 'cut' });
    }
    break;
  }
  const files = sections.map((section, index): ReviewFile => ({
    ...describeSection(section), diff: shown.get(index)?.state ?? 'missing',
  }));
  return {
    ...boundedList(files),
    diff: sections.map((_section, index) => shown.get(index)?.text ?? '').join(''),
    complete: files.every((file) => file.diff === 'complete'),
    fileCount: sections.length,
  };
}
