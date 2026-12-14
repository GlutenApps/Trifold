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
 *   on top, at their own level. A class that casts any other way (a subclass's or a book's own
 *   table, `castsOutsideMulticlassRules`) is outside these rules, which give no way to count it.
 */

/**
 * The SRD 5.1's Multiclassing Prerequisites table, by class key: "Fighter" → "Strength 13 or
 * Dexterity 13". Empty when the text has no such table. A row counts only when its score names
 * an ability, so another rule's two-column table with a 13 in it (Experience Points by
 * Challenge Rating's "13,000") is not taken for it.
 */
export function prerequisitesFromRule(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean);
    if (cells.length !== 2 || !/\b13\b/.test(cells[1]!)) continue;
    if (!abilitiesInText(cells[1]!, true).length) continue;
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
  cls: Pick<ClassOption, 'name' | 'casterType' | 'column' | 'slots'>;
  level: number;
  /** Its subclass's own slot table, for a casting subclass from a book. */
  subclassSlots?(level: number): number[];
}

/** A class's own slots at its level, by edition, as a single-classed character has them. */
function ownSlots(c: ClassAtLevel, edition: '2024' | '2014'): number[] {
  if (c.subclassSlots) return c.subclassSlots(c.level);
  return classSlots(c.cls, c.level, edition);
}

/**
 * Whether a class with levels casts as the multiclass rules read it: a full or half caster on
 * the SRD's table from its first level (a 2014 half caster from its second, when the SRD 5.1
 * Paladin and Ranger gain Spellcasting); Pact Magic, or a class casting through its own table or
 * its subclass's, once that table gives it a slot.
 */
function casts(c: ClassAtLevel, edition: '2024' | '2014'): boolean {
  if (c.level <= 0) return false;
  if (edition === '2014' && c.cls.casterType === 'HALF' && c.level < 2) return false;
  if (
    (c.cls.casterType === 'FULL' || c.cls.casterType === 'HALF') &&
    !ownTableOutsideRules(c.cls, edition)
  )
    return true;
  return ownSlots(c, edition).some((n) => n > 0);
}

/** The SRD's Pact Magic slot count by class level (index 0 is 1st). */
const PACT_MAGIC_COUNT = [1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 4, 4, 4, 4];

const tableRow = (slots: readonly number[]) => {
  const out = [...slots];
  while (out.length && !out[out.length - 1]) out.pop();
  return out.join(',');
};

/**
 * Whether a class's own slot table (a book's `slots`) is not the table its caster type gives
 * under an edition, at some level from 1st to 20th: a book class that casts at another rate
 * than the SRD's full and half casters. A Pact Magic class is compared with its pact columns,
 * or with the SRD's Pact Magic table when it has none (a book's class writes its slots as a
 * table, not as columns). False for a class with no table of its own.
 */
export function ownTableOutsideRules(
  cls: Pick<ClassOption, 'casterType' | 'column' | 'slots'>,
  edition: '2024' | '2014',
): boolean {
  if (!cls.slots) return false;
  const { slots: _own, ...plain } = cls;
  const levels = Array.from({ length: 20 }, (_, i) => i + 1);
  const pactSteps =
    cls.casterType === 'PACT' && levels.every((l) => !classSlots(plain, l, edition).length);
  const reference = (l: number): number[] => {
    if (!pactSteps) return classSlots(plain, l, edition);
    const out = Array<number>(Math.min(5, Math.ceil(l / 2))).fill(0);
    out[out.length - 1] = PACT_MAGIC_COUNT[l - 1]!;
    return out;
  };
  return levels.some((l) => tableRow(classSlots(cls, l, edition)) !== tableRow(reference(l)));
}

/** A class that casts outside the multiclass rules, and through which table. */
export interface OutsideCaster {
  name: string;
  /** `subclass`: its subclass's own table; `book`: its book's own table, not the SRD's. */
  by: 'subclass' | 'book';
}

/**
 * The classes of a character with several that cast outside the SRD's multiclass rules, which
 * count only full and half casters (and add Pact Magic on top): a class whose spells come from
 * its subclass's own table, or from its book's own table where that is not the SRD's
 * (`ownTableOutsideRules`). A class counts once that table has given it a slot, at its level or
 * below. Empty unless another class casts too (Pact Magic included): one casting class has its
 * own table as its slots, by the same rules, as a character with one class does.
 *
 * The SRD gives no way to count these, so where any is listed Level up leaves the sheet's slots
 * as they are and the rules check does not compare them; both say why.
 */
export function castsOutsideMulticlassRules(
  classes: readonly ClassAtLevel[],
  edition: '2024' | '2014',
): OutsideCaster[] {
  const levelled = classes.filter((c) => c.level > 0);
  if (levelled.filter((c) => casts(c, edition)).length < 2) return [];
  const gave = (table: (level: number) => readonly number[], level: number) =>
    Array.from({ length: Math.min(20, level) }, (_, i) => i + 1).some((l) =>
      table(l).some((n) => n > 0),
    );
  const out: OutsideCaster[] = [];
  for (const c of levelled) {
    if (out.some((o) => o.name === c.cls.name)) continue;
    if (c.subclassSlots && gave((l) => c.subclassSlots!(l), c.level)) {
      out.push({ name: c.cls.name, by: 'subclass' });
    } else if (
      ownTableOutsideRules(c.cls, edition) &&
      gave((l) => classSlots(c.cls, l, edition), c.level)
    ) {
      out.push({ name: c.cls.name, by: 'book' });
    }
  }
  return out;
}

/**
 * Why the multiclass rules do not count those classes, as the start of a sentence: "Fighter’s
 * spells come from its subclass’s own table", "Lamplighter’s spells follow its book’s own
 * table", and for several "Fighter’s and Rogue’s spells come from their subclasses’ own tables".
 */
export function outsideCastersReason(outside: readonly OutsideCaster[]): string {
  const names = outside.map((o) => `${o.name}’s`);
  const who =
    names.length <= 1
      ? (names[0] ?? '')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  if (outside.length === 1) {
    return outside[0]!.by === 'subclass'
      ? `${who} spells come from its subclass’s own table`
      : `${who} spells follow its book’s own table`;
  }
  if (outside.every((o) => o.by === 'subclass'))
    return `${who} spells come from their subclasses’ own tables`;
  if (outside.every((o) => o.by === 'book')) return `${who} spells follow their books’ own tables`;
  return `${who} spells follow tables of their own`;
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
 * With several casting classes, only full and half casters whose slots are the SRD's count; a
 * class whose own table is not (`ownTableOutsideRules`) adds nothing, and with no full or half
 * caster there are no slots but Pact Magic's. Callers stand back where such a class casts
 * beside another (`castsOutsideMulticlassRules`); a class that casts alone has its own table.
 */
export function multiclassSlotParts(
  classes: readonly ClassAtLevel[],
  edition: '2024' | '2014',
): SlotParts {
  const casting = classes.filter((c) => c.cls.casterType !== 'PACT' && casts(c, edition));
  const pact = classes.filter((c) => c.level > 0 && c.cls.casterType === 'PACT');
  let slots: number[];
  if (casting.length <= 1) {
    slots = casting[0] ? [...ownSlots(casting[0], edition)] : [];
  } else {
    const level = casting.reduce((n, c) => {
      if (ownTableOutsideRules(c.cls, edition)) return n;
      if (c.cls.casterType === 'FULL') return n + c.level;
      if (c.cls.casterType === 'HALF')
        return n + (edition === '2014' ? Math.floor(c.level / 2) : Math.ceil(c.level / 2));
      return n;
    }, 0);
    slots =
      level > 0 ? spellSlots({ casterType: 'FULL', column: () => '' }, Math.min(20, level)) : [];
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
