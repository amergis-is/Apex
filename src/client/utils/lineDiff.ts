export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

/** Above this many compared pairs the table is too large to build while the user waits. */
const MAX_PAIRS = 4_000_000;

/** Line-by-line changes from one text to the next, or null when the texts are too long to compare. */
export function lineDiff(before: string, after: string): DiffLine[] | null {
  const left = before.split('\n');
  const right = after.split('\n');
  let start = 0;
  while (start < left.length && start < right.length && left[start] === right[start]) start += 1;
  let endLeft = left.length;
  let endRight = right.length;
  while (endLeft > start && endRight > start && left[endLeft - 1] === right[endRight - 1]) {
    endLeft -= 1;
    endRight -= 1;
  }
  const rows = endLeft - start;
  const columns = endRight - start;
  if (rows * columns > MAX_PAIRS) return null;

  // common[i][j] is the longest shared run of lines from left row i and right column j onward.
  const width = columns + 1;
  const common = new Uint32Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = columns - 1; j >= 0; j -= 1) {
      common[i * width + j] = left[start + i] === right[start + j]
        ? common[(i + 1) * width + j + 1] + 1
        : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }

  const lines: DiffLine[] = left.slice(0, start).map((text) => ({ kind: 'same', text }));
  let i = 0;
  let j = 0;
  while (i < rows || j < columns) {
    if (i < rows && j < columns && left[start + i] === right[start + j]) {
      lines.push({ kind: 'same', text: left[start + i] });
      i += 1;
      j += 1;
    } else if (i < rows && (j >= columns || common[(i + 1) * width + j] >= common[i * width + j + 1])) {
      lines.push({ kind: 'removed', text: left[start + i] });
      i += 1;
    } else {
      lines.push({ kind: 'added', text: right[start + j] });
      j += 1;
    }
  }
  for (const text of left.slice(endLeft)) lines.push({ kind: 'same', text });
  return lines;
}

/** The changed lines with a few unchanged lines around them. A gap is one line with the count. */
export function changedLines(diff: readonly DiffLine[], context = 2): Array<DiffLine | { kind: 'gap'; count: number }> {
  const near = diff.map((_, index) => diff
    .slice(Math.max(0, index - context), index + context + 1)
    .some((line) => line.kind !== 'same'));
  const shown: Array<DiffLine | { kind: 'gap'; count: number }> = [];
  diff.forEach((line, index) => {
    if (near[index]) {
      shown.push(line);
      return;
    }
    const last = shown[shown.length - 1];
    if (last?.kind === 'gap') last.count += 1;
    else shown.push({ kind: 'gap', count: 1 });
  });
  return shown;
}
