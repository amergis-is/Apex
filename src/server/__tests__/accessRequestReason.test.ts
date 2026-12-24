import {
  ACCESS_REQUEST_REASON_MAX_LENGTH,
  ACCESS_REQUEST_REASON_MIN_LENGTH,
  getAccessRequestReasonLength,
  isValidAccessRequestReason,
  normalizeAccessRequestReason,
} from '../../shared/accessRequestReason';

describe('accessRequestReason (VT-18)', () => {
  it('trims surrounding whitespace while preserving internal whitespace', () => {
    expect(normalizeAccessRequestReason('  need access\nto MaxView  ')).toBe('need access\nto MaxView');
  });

  it('rejects empty and whitespace-only strings', () => {
    expect(isValidAccessRequestReason('')).toBe(false);
    expect(isValidAccessRequestReason('   \n\t  ')).toBe(false);
  });

  it('accepts 1 to 500 code points and rejects 501', () => {
    expect(ACCESS_REQUEST_REASON_MIN_LENGTH).toBe(1);
    expect(ACCESS_REQUEST_REASON_MAX_LENGTH).toBe(500);
    expect(isValidAccessRequestReason('a')).toBe(true);
    expect(isValidAccessRequestReason('a'.repeat(500))).toBe(true);
    expect(isValidAccessRequestReason(`  ${'a'.repeat(500)}  `)).toBe(true);
    expect(isValidAccessRequestReason('a'.repeat(501))).toBe(false);
  });

  it('counts emoji as single Unicode code points matching Postgres char_length', () => {
    const fiveHundredEmoji = '🚀'.repeat(500);
    expect(fiveHundredEmoji.length).toBe(1000);
    expect(getAccessRequestReasonLength(fiveHundredEmoji)).toBe(500);
    expect(isValidAccessRequestReason(fiveHundredEmoji)).toBe(true);
    expect(isValidAccessRequestReason('🚀'.repeat(501))).toBe(false);
  });
});
