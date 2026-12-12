import type { Ability, CharacterEdition, Sheet } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { spellCounts2014 } from './build2014';
import { spellCounts } from './build2024';
import { castingAbilityOf, findClass, type ClassDefinitions } from './definitions';

/** How many spells a class has prepared, beside how many it may prepare at its level. */
export interface PreparedCount {
  /** The class row's name, as the sheet spells it. */
  name: string;
  prepared: number;
  limit: number;
}

const sameClass = (a: string, b: string) => normalizeKey(a) === normalizeKey(b);

/**
 * The preparation count for each class on the sheet that prepares spells (CHARACTER-SHEET.md 16):
 * the spells of level 1 and up marked prepared, against the class's limit at its level. The limit
 * is the 2024 class's Prepared Spells column, or for a 2014 cleric, druid, paladin or wizard its
 * level (half of it for a paladin) plus its casting modifier; a class that learns spells rather
 * than preparing them, or that has no spells yet at its level, has no count. With several such
 * classes a spell counts for the class it names, and a spell naming none for the class that casts
 * with the sheet's own ability (the first one when none does). A class the books do not offer has
 * no count: nothing says its limit.
 */
export function preparedCounts(
  sheet: Pick<Sheet, 'classes' | 'spells' | 'spellcastingAbility'>,
  modifiers: Readonly<Record<Ability, number>>,
  edition: CharacterEdition,
  defs: Pick<ClassDefinitions, 'classes'> | null | undefined,
): PreparedCount[] {
  if (!defs) return [];
  const casters = sheet.classes.flatMap((row) => {
    const name = row.name.trim();
    const cls = name ? findClass(row, defs) : undefined;
    if (!cls || row.level < 1) return [];
    let limit: number;
    let ability: Ability | null = row.spellcastingAbility ?? null;
    if (edition === '2014') {
      ability ??= castingAbilityOf(cls, '2014') ?? sheet.spellcastingAbility;
      // spellCounts2014 wants a score; this one has the sheet's modifier, items included.
      const score = ability ? 10 + 2 * modifiers[ability] : 10;
      const counts = spellCounts2014(cls, row.level, score);
      limit = counts.prepares ? counts.spells : 0;
    } else {
      ability ??= castingAbilityOf(cls, '2024') ?? sheet.spellcastingAbility;
      limit = spellCounts(cls, row.level).prepared;
    }
    return limit > 0 ? [{ name, ability, limit }] : [];
  });
  if (!casters.length) return [];
  const home =
    casters.find((c) => c.ability && c.ability === sheet.spellcastingAbility) ?? casters[0]!;
  // A spell cast as another class on the sheet (a 2014 sorcerer's, say) counts for none.
  const countsFor = (spellClass: string | undefined) => {
    const named = spellClass?.trim();
    if (!named || !sheet.classes.some((r) => sameClass(r.name, named))) return home;
    return casters.find((c) => sameClass(c.name, named)) ?? null;
  };
  const prepared = sheet.spells.filter((s) => s.level > 0 && s.prepared);
  return casters.map((c) => ({
    name: c.name,
    limit: c.limit,
    prepared: prepared.filter((s) => countsFor(s.class) === c).length,
  }));
}
