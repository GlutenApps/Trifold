import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TITLE_BAR_OVERLAY, TV_BG, WINDOW_BG } from './palette';

// The places that cannot read the CSS tokens keep copies of them (ADR 0094). Each copy is checked
// against renderer/styles/global.css here, so a palette change that misses one fails.

const read = (path: string) => readFileSync(join(__dirname, path), 'utf8');

/** Each rule's selectors and custom properties, comments removed. */
function rules(css: string): { selectors: string[]; props: Map<string, string> }[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    selectors: m[1]!.split(',').map((s) => s.trim()),
    props: new Map(
      [...m[2]!.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((d) => [d[1]!, d[2]!.trim()]),
    ),
  }));
}

/** The custom properties of every rule whose selector list is exactly `selectors`, in order. */
function propsOf(css: string, ...selectors: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const rule of rules(css)) {
    if (rule.selectors.join(',') !== selectors.join(',')) continue;
    for (const [k, v] of rule.props) out.set(k, v);
  }
  return out;
}

/** A colour for comparison: lower case, #abc written as #aabbcc. */
function norm(value: string): string {
  const v = value.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
  return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : v;
}

const globalCss = read('../renderer/styles/global.css');
const dark = propsOf(globalCss, ':root');
const light = new Map([...dark, ...propsOf(globalCss, ":root[data-theme='light']")]);
const MAP_SCOPES = ['.player', '.map-surface', '.pc-map-surface', '.pc-tv-top', '.pc-tv-corner'];
const mapHues = propsOf(globalCss, ...MAP_SCOPES);

/** A token's colour in one theme, following a plain `var(--other)` to its value. */
function token(theme: Map<string, string>, name: string): string {
  let value = theme.get(name);
  for (let i = 0; value !== undefined && i < 5; i++) {
    const ref = /^var\((--[\w-]+)\)$/.exec(value);
    if (!ref) break;
    value = theme.get(ref[1]!);
  }
  if (value === undefined) throw new Error(`no ${name} token`);
  return norm(value);
}

describe('the palette copies outside global.css', () => {
  it('finds the token blocks it checks against', () => {
    expect(token(dark, '--bg')).toMatch(/^#[0-9a-f]{6}$/);
    expect(token(light, '--bg')).not.toBe(token(dark, '--bg'));
    expect(mapHues.size).toBeGreaterThan(0);
  });

  it('gives main the window colours of the tokens', () => {
    expect(norm(WINDOW_BG)).toBe(token(dark, '--bg'));
    expect(norm(TV_BG)).toBe(token(dark, '--tv-black'));
    for (const [theme, props] of [
      ['dark', dark],
      ['light', light],
    ] as const) {
      expect(norm(TITLE_BAR_OVERLAY[theme].color), theme).toBe(token(props, '--bg-rail'));
      expect(norm(TITLE_BAR_OVERLAY[theme].symbolColor), theme).toBe(token(props, '--text-muted'));
    }
  });

  it('gives the splash the dark theme’s colours', () => {
    const splash = propsOf(
      read('splash.html').replace(/^[\s\S]*?<style>|<\/style>[\s\S]*$/g, ''),
      ':root',
    );
    const pairs = [
      ['--slate', '--bg'],
      ['--surface', '--bg-panel'],
      ['--text', '--text'],
      ['--muted', '--text-muted'],
      ['--rust', '--rust'],
    ] as const;
    for (const [own, tok] of pairs) {
      expect(norm(splash.get(own) ?? ''), own).toBe(token(dark, tok));
    }
  });

  it('gives the phone page’s browser bar the dark theme’s rail', () => {
    const html = read('../web/index.html');
    const theme = /<meta\s+name="theme-color"\s+content="([^"]+)"/.exec(html);
    expect(theme).not.toBeNull();
    expect(norm(theme![1]!)).toBe(token(dark, '--bg-rail'));
  });

  it('keeps the dark theme’s hues on the map surfaces', () => {
    for (const hue of ['--red', '--amber', '--green', '--blue', '--accent', '--accent-contrast']) {
      expect(norm(mapHues.get(hue) ?? ''), hue).toBe(token(dark, hue));
    }
    expect(norm(mapHues.get('--neutral') ?? '')).toBe(token(dark, '--text-muted'));
  });

  it('gives the logo’s fallbacks the brand tokens of each theme', () => {
    const mark = read('../renderer/features/shell/TrifoldMark.tsx');
    for (const [theme, props] of [
      ['dark', dark],
      ['light', light],
    ] as const) {
      const line = new RegExp(
        `${theme}: \\{ frame: 'var\\(--brand-frame, (#[0-9A-Fa-f]+)\\)', core: 'var\\(--brand-core, (#[0-9A-Fa-f]+)\\)' \\}`,
      ).exec(mark);
      expect(line, theme).not.toBeNull();
      expect(norm(line![1]!), theme).toBe(token(props, '--brand-frame'));
      expect(norm(line![2]!), theme).toBe(token(props, '--brand-core'));
    }
  });
});
