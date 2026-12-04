import type { Ability } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { spellSlots, type ClassOption } from './build2024';
import { spellSlots2014 } from './build2014';

/**
 * Multiclassing (ADR 0085 item 6): the ability scores a new class needs, and the spell slots of
 * several classes (the character level is `characterLevel`, in derive). The rules are the SRD's "Multiclassing" section:
 * - **Prerequisites:** 13 in the primary ability of the new class and of every current one. The
 *   2024 classes name their primary ability; the 2014 ones are read from the SRD 5.1's
 *   prerequisites table (`prerequisitesFromRule`).
 * - **Spell slots:** with the Spellcasting feature from one class only, that class's own table.
 *   With several, the Multiclass Spellcaster table (the full caster's) at the levels of the full
 *   casters plus half the half casters' (2024 rounds up, 2014 down). Pact Magic slots are added
 *   on top, at their own level.
 */

const ABILITY_BY_WORD: ReadonlyArray<[RegExp, Ability]> = [
  [/\bstrength\b/i, 'str'],
  [/\bdexterity\b/i, 'dex'],
  [/\bconstitution\b/i, 'con'],
  [/\bintelligence\b/i, 'int'],
  [/\bwisdom\b/i, 'wis'],
  [/\bcharisma\b/i, 'cha'],
];

/**
 * The SRD 5.1's Multiclassing Prerequisites table, by class key: "Fighter" → "Strength 13 or
 * Dexterity 13". Empty when the text has no such table.
 */
export function prerequisitesFromRule(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length !== 2 || !/\b13\b/.test(cells[1]!)) continue;
    out.set(normalizeKey(cells[0]!), cells[1]!);
  }
  return out;
}

/**
 * What a class needs to be multiclassed into or out of: its abilities, all of them (`and`) or
 * any one (`or`). Null when neither its record nor the table says.
 */
export function classPrerequisite(
  cls: Pick<ClassOption, 'key' | 'name' | 'primaryAbility'>,
  table?: ReadonlyMap<string, string>,
): { abilities: Ability[]; any: boolean } | null {
  const text =
    table?.get(normalizeKey(cls.key)) ?? table?.get(normalizeKey(cls.name)) ?? cls.primaryAbility;
  const abilities = ABILITY_BY_WORD.filter(([re]) => re.test(text)).map(([, a]) => a);
  if (!abilities.length) return null;
  return { abilities, any: /\bor\b/i.test(text) };
}

/** A prerequisite in words: "Strength 13 or Dexterity 13". */
const NAMES: Readonly<Record<Ability, string>> = {
  str: 'Strength',
  dex: 'Dexterity',
  con: 'Constitution',
  int: 'Intelligence',
  wis: 'Wisdom',
  cha: 'Charisma',
};

/**
 * The prerequisites a character does not meet to take a level in a new class, one line for each
 * class that names one ("Wizard: Intelligence 13"); empty when it may. A class whose
 * prerequisite is unknown is not held against it.
 */
export function multiclassUnmet(
  into: Pick<ClassOption, 'key' | 'name' | 'primaryAbility'>,
  current: ReadonlyArray<Pick<ClassOption, 'key' | 'name' | 'primaryAbility'>>,
  abilities: Readonly<Record<Ability, number>>,
  table?: ReadonlyMap<string, string>,
): string[] {
  const out: string[] = [];
  for (const cls of [into, ...current]) {
    const p = classPrerequisite(cls, table);
    if (!p) continue;
    const ok = p.any
      ? p.abilities.some((a) => abilities[a] >= 13)
      : p.abilities.every((a) => abilities[a] >= 13);
    if (!ok) {
      out.push(
        `${cls.name}: ${p.abilities.map((a) => `${NAMES[a]} 13`).join(p.any ? ' or ' : ' and ')}`,
      );
    }
  }
  return out;
}

/** One class of a character, as the slots read it: its definition and its level. */
export interface ClassAtLevel {
  cls: Pick<ClassOption, 'casterType' | 'column' | 'slots'>;
  level: number;
  /** Its subclass's own slot table, for a casting subclass from a book. */
  subclassSlots?(level: number): number[];
}

/** A class's own slots at its level, by edition, as a single-classed character has them. */
function ownSlots(c: ClassAtLevel, edition: '2024' | '2014'): number[] {
  if (c.subclassSlots) return c.subclassSlots(c.level);
  const s = spellSlots(c.cls, c.level);
  return edition === '2014' ? spellSlots2014(c.cls, c.level, s) : s;
}

/** A character's spell slots by slot level, for one class or several (see above). */
export function multiclassSlots(
  classes: readonly ClassAtLevel[],
  edition: '2024' | '2014',
): number[] {
  const casting = classes.filter(
    (c) =>
      c.level > 0 &&
      (c.cls.casterType === 'FULL' ||
        c.cls.casterType === 'HALF' ||
        (c.cls.casterType !== 'PACT' && (!!c.cls.slots || !!c.subclassSlots))),
  );
  const pact = classes.filter((c) => c.level > 0 && c.cls.casterType === 'PACT');
  let slots: number[];
  if (casting.length <= 1) {
    slots = casting[0] ? ownSlots(casting[0], edition) : [];
  } else {
    // Only the SRD's full and half casters count; a book's own table has no multiclass rule.
    const level = casting.reduce((n, c) => {
      if (c.cls.casterType === 'FULL') return n + c.level;
      if (c.cls.casterType === 'HALF')
        return n + (edition === '2014' ? Math.floor(c.level / 2) : Math.ceil(c.level / 2));
      return n;
    }, 0);
    slots =
      level > 0 ? spellSlots({ casterType: 'FULL', column: () => '' }, Math.min(20, level)) : [];
  }
  for (const p of pact) {
    ownSlots(p, edition).forEach((n, i) => {
      while (slots.length <= i) slots.push(0);
      slots[i]! += n;
    });
  }
  return slots;
}
