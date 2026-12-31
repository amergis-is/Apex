/**
 * The block an agent adds to its reply to report notes for later steps. Apex reads it and removes it
 * before a person, a step output, or a later prompt sees the reply.
 */

/**
 * Only a block that starts a line and holds an object counts, so prose that names the tag stays. A
 * code fence goes with the block only when it is on both sides: one before it can close other code.
 */
const BODY = String.raw`[ \t]*<run-context>\s*(\{[\s\S]*?\})\s*<\/run-context>[ \t]*`;
const BLOCK = new RegExp(
  `^\`\`\`[a-z]*[ \\t]*\\n${BODY}\\n\`\`\`[ \\t]*$\\n?|^${BODY}\\n?`, 'gm',
);
const UNFINISHED_BLOCK = /^[ \t]*<run-context>\s*(?:\{[\s\S]*)?$/m;
/** The opening tag while only its first characters have arrived. */
const PARTIAL_TAG = /\n?^[ \t]*<(?:r(?:u(?:n(?:-(?:c(?:o(?:n(?:t(?:e(?:x(?:t)?)?)?)?)?)?)?)?)?)?)?$/m;

export function stripRunContextBlock(text: string): string {
  if (!text.includes('<run-context>')) return text;
  const stripped = text.replace(BLOCK, '');
  return stripped === text ? text : stripped.replace(/\n{3,}/g, '\n\n').trim();
}

/** For a reply that is still arriving, where the block may not be closed yet. */
export function stripStreamingRunContextBlock(text: string): string {
  if (!text.includes('<')) return text;
  const stripped = stripRunContextBlock(text);
  const open = UNFINISHED_BLOCK.exec(stripped);
  if (open) return stripped.slice(0, open.index).trimEnd();
  const lastLine = stripped.lastIndexOf('\n') + 1;
  return PARTIAL_TAG.test(stripped.slice(lastLine)) ? stripped.slice(0, lastLine).trimEnd() : stripped;
}

/** The JSON text of the last block, or null when the reply has none. */
export function runContextBlockJson(text: string): string | null {
  const blocks = [...text.matchAll(BLOCK)];
  return blocks.length > 0 ? blocks[blocks.length - 1][1] ?? blocks[blocks.length - 1][2] : null;
}
