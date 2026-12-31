import * as fs from 'fs';
import * as path from 'path';
import { THEME_CYCLE, THEME_OPTIONS, getThemeOption, getThemesByCategory, isThemeMode } from '../themes';

const readClientFile = (relativePath: string) =>
  fs.readFileSync(path.join(process.cwd(), 'src/client', relativePath), 'utf8');

const appCss = readClientFile('App.css');
const sidebarCss = readClientFile('components/AppSidebar.module.css');

function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start === -1) throw new Error(`Rule not found: ${selector}`);
  return css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
}

function declarations(css: string, selector: string): Map<string, string> {
  const body = ruleBody(css, selector).replace(/\/\*[\s\S]*?\*\//g, '');
  return new Map(
    [...body.matchAll(/([\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]),
  );
}

type Rgb = [number, number, number];

function parseHex(value: string): Rgb {
  const match = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(value);
  if (!match) throw new Error(`Expected a six-digit hex color, got: ${value}`);
  return [match[1], match[2], match[3]].map((channel) => parseInt(channel, 16)) as Rgb;
}

/** WCAG 2 relative luminance. */
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

function hue([r, g, b]: Rgb): number {
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return 0;
  let sector: number;
  if (max === r) sector = (g - b) / delta;
  else if (max === g) sector = (b - r) / delta + 2;
  else sector = (r - g) / delta + 4;
  return (sector * 60 + 360) % 360;
}

function hueDistance(a: Rgb, b: Rgb): number {
  const difference = Math.abs(hue(a) - hue(b));
  return Math.min(difference, 360 - difference);
}

/** `color-mix(in srgb, foreground percent%, background)` for opaque colors. */
function tint(foreground: Rgb, percent: number, background: Rgb): Rgb {
  const weight = percent / 100;
  return foreground.map((channel, i) => channel * weight + background[i] * (1 - weight)) as Rgb;
}

const blossomColor = (property: string): Rgb => {
  const value = declarations(appCss, '[data-theme="blossom"]').get(property);
  if (!value) throw new Error(`Blossom does not define ${property}`);
  return parseHex(value);
};

const BACKGROUNDS = ['--bg-primary', '--bg-secondary', '--bg-tertiary'];
const AA_TEXT = 4.5;

describe('theme options', () => {
  it('adds Blossom to Classic, directly after Pearl', () => {
    expect(getThemeOption('blossom')).toEqual({
      value: 'blossom',
      label: 'Blossom',
      description: 'White and soft pink',
      category: 'classic',
      preview: 'linear-gradient(135deg, #FFFFFF 0%, #FCE4EC 100%)',
      accents: ['#FFFFFF', '#FCE4EC', expect.any(String)],
    });
    expect(THEME_CYCLE.indexOf('blossom')).toBe(THEME_CYCLE.indexOf('pearl') + 1);
    expect(isThemeMode('blossom')).toBe(true);
  });

  it('shows the Blossom accent color in the last preview chip', () => {
    const chip = getThemeOption('blossom')?.accents[2] ?? '';
    expect(parseHex(chip)).toEqual(blossomColor('--accent-color'));
  });

  it('has seven Classic, six Atmosphere and six Neon themes', () => {
    expect(getThemesByCategory('classic')).toHaveLength(7);
    expect(getThemesByCategory('atmosphere')).toHaveLength(6);
    expect(getThemesByCategory('neon')).toHaveLength(6);
  });

  it('keeps the value, label and order of the other 18 themes', () => {
    const others = THEME_OPTIONS.filter((option) => option.value !== 'blossom');
    expect(others.map((option) => [option.value, option.label])).toEqual([
      ['light', 'Light'],
      ['dark', 'Dark'],
      ['amergis', 'Amergis'],
      ['slate', 'Slate'],
      ['ocean', 'Ocean'],
      ['pearl', 'Pearl'],
      ['midnight', 'Midnight'],
      ['dusk', 'Dusk'],
      ['aurora', 'Aurora'],
      ['glacier', 'Glacier'],
      ['ember', 'Ember'],
      ['haze', 'Haze'],
      ['neon', 'Neon'],
      ['volt', 'Volt'],
      ['plasma', 'Plasma'],
      ['pink', 'Pink'],
      ['ice', 'Aurora'],
      ['flare', 'Flare'],
    ]);
  });
});

describe('Blossom color variables', () => {
  it('defines the same properties as Pearl and no glow', () => {
    const blossom = [...declarations(appCss, '[data-theme="blossom"]').keys()].sort();
    const pearl = [...declarations(appCss, '[data-theme="pearl"]').keys()].sort();
    expect(blossom).toEqual(pearl);
    expect(blossom).toContain('color-scheme');
    expect(blossom.filter((property) => property.startsWith('--glow-'))).toEqual([]);
  });

  it('is a light theme with a white page', () => {
    const blossom = declarations(appCss, '[data-theme="blossom"]');
    expect(blossom.get('color-scheme')).toBe('light');
    expect(blossomColor('--bg-primary')).toEqual([255, 255, 255]);
    expect(blossomColor('--bg-page')).toEqual([255, 255, 255]);
  });

  describe.each(BACKGROUNDS)('on %s', (background) => {
    it.each([
      '--text-primary',
      '--text-secondary',
      '--text-muted',
      '--accent-color',
      '--error-color',
      '--success-color',
    ])('%s has a contrast ratio of at least 4.5:1', (text) => {
      expect(contrast(blossomColor(text), blossomColor(background))).toBeGreaterThanOrEqual(AA_TEXT);
    });
  });

  it.each(['--accent-color', '--accent-hover'])('--on-accent is readable on %s', (fill) => {
    expect(contrast(blossomColor('--on-accent'), blossomColor(fill))).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('keeps the active sidebar item readable on its accent tint', () => {
    const percent = Number(/(\d+)%/.exec(ruleBody(sidebarCss, '.navItem.active'))?.[1]);
    expect(percent).toBeGreaterThan(0);
    const accent = blossomColor('--accent-color');
    const background = tint(accent, percent, blossomColor('--bg-secondary'));
    expect(contrast(accent, background)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('keeps the active sidebar item readable on its darker hover tint', () => {
    const percent = Number(/(\d+)%/.exec(ruleBody(sidebarCss, '.navItem.active:hover'))?.[1]);
    expect(percent).toBeGreaterThan(0);
    const textToken = /var\((--[\w-]+)\)/.exec(
      declarations(sidebarCss, '[data-theme="blossom"] .navItem.active:hover').get('color') ?? '',
    )?.[1];
    const background = tint(blossomColor('--accent-color'), percent, blossomColor('--bg-secondary'));
    expect(contrast(blossomColor(textToken ?? ''), background)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  it('separates the error color from the accent by at least 30 degrees of hue', () => {
    expect(
      hueDistance(blossomColor('--error-color'), blossomColor('--accent-color')),
    ).toBeGreaterThanOrEqual(30);
  });
});

describe('Blossom component corrections', () => {
  it.each(['components/ReleaseView.css', 'components/DetailsPanel.css'])(
    '%s scopes each Blossom selector to the Blossom theme',
    (file) => {
      const css = readClientFile(file).replace(/\/\*[\s\S]*?\*\//g, '');
      const selectors = [...css.matchAll(/([^{}]+)\{/g)]
        .flatMap((match) => match[1].split(','))
        .map((selector) => selector.trim())
        .filter((selector) => selector.includes('blossom'));
      expect(selectors.length).toBeGreaterThan(0);
      expect(selectors.filter((selector) => !selector.startsWith('[data-theme="blossom"] '))).toEqual([]);
    },
  );
});
