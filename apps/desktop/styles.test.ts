import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The declarations each plain selector gets, from every rule that names it, later rules winning. */
function declarationsBySelector(css: string): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = m[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    const decls = m[2]!
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const at = d.indexOf(':');
        return [
          d.slice(0, at).trim(),
          d
            .slice(at + 1)
            .trim()
            .replace(/\s+/g, ' '),
        ] as const;
      });
    for (const sel of selectors) {
      const map = out.get(sel) ?? new Map<string, string>();
      for (const [prop, value] of decls) map.set(prop, value);
      out.set(sel, map);
    }
  }
  return out;
}

const LAYOUT = [
  'columns',
  'column-gap',
  'grid-template-columns',
  'gap',
  'min-height',
  'width',
  'height',
  'margin',
  'box-shadow',
];

describe('the character sheet’s styles', () => {
  // ADR 0084: the editor is the sheet in its editing state, so pressing Edit moves no column.
  it('gives the editor’s skills, passives and proficiency diamond the read-only sheet’s sizes', () => {
    const css = readFileSync(join(__dirname, 'src/renderer/styles/character.css'), 'utf8');
    const rules = declarationsBySelector(css);
    const pairs = [
      ['.sh-skills', '.ed-skills'],
      ['.sh-skill', '.ed-skill'],
      ['.sh-mini', '.ed-mini'],
      ['.sh-mini > div', '.ed-mini > div'],
      ['.sh-prof', '.ed-dia'],
      ['.sh-prof.expertise', '.ed-dia.e'],
    ] as const;
    for (const [sheet, editor] of pairs) {
      const pick = (sel: string) =>
        Object.fromEntries(
          LAYOUT.flatMap((p) => (rules.get(sel)?.has(p) ? [[p, rules.get(sel)!.get(p)]] : [])),
        );
      expect(pick(sheet), sheet).not.toEqual({});
      expect(pick(editor), editor).toEqual(pick(sheet));
    }
  });
});

/** Every stylesheet under src/, as paths. */
function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return cssFiles(path);
    return entry.name.endsWith('.css') ? [path] : [];
  });
}

// Hex, rgb(), rgba(), hsl(), hsla(), and the white and black keywords (not white-space).
const COLOUR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(|(?<![\w-])(?:white|black)(?![\w-])/i;

describe('colours in the stylesheets', () => {
  // ADR 0094: every colour is a token from global.css. Only the token declarations there may
  // write one out (splash.html, which cannot load the tokens, is checked by palette.test.ts).
  it('writes no colour outside the token declarations in global.css', () => {
    const tokenFile = join(__dirname, 'src/renderer/styles/global.css');
    const found: string[] = [];
    for (const file of cssFiles(join(__dirname, 'src'))) {
      // Comments blanked, so offsets still give the right line.
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, (c) =>
        c.replace(/[^\n]/g, ' '),
      );
      // Each piece of text before a { is a selector or an at-rule; before a ; or } a declaration.
      for (const m of text.matchAll(/([^{};]*)([{};])/g)) {
        if (m[2] === '{') continue;
        const decl = m[1]!.trim();
        const at = decl.indexOf(':');
        if (at < 0) continue;
        if (file === tokenFile && decl.startsWith('--')) continue;
        if (COLOUR_LITERAL.test(decl.slice(at + 1))) {
          const line = text.slice(0, m.index! + m[1]!.search(/\S/)).split('\n').length;
          found.push(`${relative(__dirname, file)}:${line}: ${decl.replace(/\s+/g, ' ')}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('catches the literals it is meant to', () => {
    for (const bad of ['#fff', '#14181d', 'rgba(0, 0, 0, 0.5)', 'hsl(0 0% 0%)', 'white', 'black']) {
      expect(COLOUR_LITERAL.test(`  color: ${bad};`), bad).toBe(true);
    }
    for (const fine of [
      'nowrap',
      'var(--danger)',
      'color-mix(in srgb, var(--red) 20%, transparent)',
    ]) {
      expect(COLOUR_LITERAL.test(`  color: ${fine};`), fine).toBe(false);
    }
  });
});
