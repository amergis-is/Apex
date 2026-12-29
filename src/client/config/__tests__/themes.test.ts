import { THEME_CYCLE, THEME_OPTIONS, isThemeMode } from '../themes';

describe('themes registry', () => {
  it('includes stream in ThemeMode via isThemeMode', () => {
    expect(isThemeMode('stream')).toBe(true);
  });

  it('orders ocean → stream → pearl in THEME_CYCLE', () => {
    const oceanIdx = THEME_CYCLE.indexOf('ocean');
    const streamIdx = THEME_CYCLE.indexOf('stream');
    const pearlIdx = THEME_CYCLE.indexOf('pearl');
    expect(oceanIdx).toBeGreaterThanOrEqual(0);
    expect(streamIdx).toBe(oceanIdx + 1);
    expect(pearlIdx).toBe(streamIdx + 1);
  });

  it('advances from ocean to stream when cycling THEME_CYCLE', () => {
    const oceanIdx = THEME_CYCLE.indexOf('ocean');
    const next = THEME_CYCLE[(oceanIdx + 1) % THEME_CYCLE.length];
    expect(next).toBe('stream');
  });

  it('registers Stream between ocean and pearl in THEME_OPTIONS', () => {
    const oceanIndex = THEME_OPTIONS.findIndex((o) => o.value === 'ocean');
    const streamOption = THEME_OPTIONS[oceanIndex + 1];
    expect(streamOption.value).toBe('stream');
    expect(streamOption.label).toBe('Stream');
    expect(streamOption.description).toBe('Near-black green accent');
    expect(streamOption.category).toBe('classic');
    expect(THEME_OPTIONS[oceanIndex + 2].value).toBe('pearl');
  });
});