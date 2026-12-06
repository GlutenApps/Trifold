import type { Ability } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { ABILITY_NAMES, abilitiesInText } from '../abilities';
import { classSlots, spellSlots, type ClassOption } from './definitions';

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
  const abilities = abilitiesInText(text, true);
  if (!abilities.length) return null;
  return { abilities, any: /\bor\b/i.test(text) };
}

/**
 * The prerequisites a character does not meet to take a level in a new class, one line for each
 * class that names one, in words ("Wizard: Intelligence 13", "Strength 13 or Dexterity 13");
 * empty when it may. A class whose prerequisite is unknown is not held against it.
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
        `${cls.name}: ${p.abilities.map((a) => `${ABILITY_NAMES[a]} 13`).join(p.any ? ' or ' : ' and ')}`,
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
  return classSlots(c.cls, c.level, edition);
}

/** A character's spell slots, and which of them are Pact Magic's. */
export interface SlotParts {
  /** Every slot by slot level, 1st first: Spellcasting's with Pact Magic's added. */
  slots: number[];
  /**
   * The Pact Magic slots inside `slots`, when a class with levels has Pact Magic and its slots
   * are of one level (the SRD's are). Null with no such class, or one that has no slots yet.
   */
  pact: { level: number; count: number } | null;
  /** Whether `slots` holds slots that are not Pact Magic's. */
  other: boolean;
}

/**
 * A character's spell slots by slot level, for one class or several (see above), with the Pact
 * Magic part told apart: a short rest gives back only that part.
 *
 * Several casting classes of which none is a full or half caster (each casts through a book's
 * own table) get, level by level, the larger of their own tables. That is a floor and not a
 * rule from the SRD, which has none for them: the character never has fewer slots than one of
 * its classes alone gives.
 */
export function multiclassSlotParts(
  classes: readonly ClassAtLevel[],
  edition: '2024' | '2014',
): SlotParts {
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
    slots = casting[0] ? [...ownSlots(casting[0], edition)] : [];
  } else {
    // Only the SRD's full and half casters count; a book's own table has no multiclass rule.
    const level = casting.reduce((n, c) => {
      if (c.cls.casterType === 'FULL') return n + c.level;
      if (c.cls.casterType === 'HALF')
        return n + (edition === '2014' ? Math.floor(c.level / 2) : Math.ceil(c.level / 2));
      return n;
    }, 0);
    if (level > 0) {
      slots = spellSlots({ casterType: 'FULL', column: () => '' }, Math.min(20, level));
    } else {
      // No full or half caster among them: the larger of their own tables at each slot level.
      slots = [];
      for (const c of casting) {
        ownSlots(c, edition).forEach((n, i) => {
          while (slots.length <= i) slots.push(0);
          slots[i] = Math.max(slots[i]!, n);
        });
      }
    }
  }
  const other = slots.some((n) => n > 0);
  const added: number[] = [];
  for (const p of pact) {
    ownSlots(p, edition).forEach((n, i) => {
      while (slots.length <= i) slots.push(0);
      slots[i]! += n;
      added[i] = (added[i] ?? 0) + n;
    });
  }
  const levels = added.flatMap((n, i) => (n > 0 ? [{ level: i + 1, count: n }] : []));
  return { slots, pact: levels.length === 1 ? levels[0]! : null, other };
}

/** A character's spell slots by slot level, for one class or several (see above). */
export function multiclassSlots(
  classes: readonly ClassAtLevel[],
  edition: '2024' | '2014',
): number[] {
  return multiclassSlotParts(classes, edition).slots;
}
