import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
