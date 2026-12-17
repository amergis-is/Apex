/**
 * A short text preview of a gated step's output, for the Teams approval card (Part 4 item #4).
 *
 * It prefers a `summary` string from the output. Otherwise it lists up to four top-level scalar
 * fields. Nested objects and lists are skipped. The text is clipped so the card stays small.
 */
const MAX_SUMMARY_CHARS = 600;
const MAX_FIELDS = 4;

export function summarizeStepOutput(output: unknown): string | null {
  const text = summarize(output);
  if (!text) return null;
  return text.length > MAX_SUMMARY_CHARS
    ? `${text.slice(0, MAX_SUMMARY_CHARS - 1).trimEnd()}…`
    : text;
}

function summarize(output: unknown): string | null {
  if (typeof output === 'string') return output.trim() || null;
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return null;

  const record = output as Record<string, unknown>;
  if (typeof record.summary === 'string' && record.summary.trim()) return record.summary.trim();

  const fields = Object.entries(record)
    .filter(([, value]) => isScalarText(value))
    .slice(0, MAX_FIELDS)
    .map(([key, value]) => `${labelFor(key)}: ${String(value).trim()}`);
  return fields.length > 0 ? fields.join('\n') : null;
}

function isScalarText(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== '';
  return typeof value === 'number' || typeof value === 'boolean';
}

function labelFor(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (character) => character.toUpperCase());
}
