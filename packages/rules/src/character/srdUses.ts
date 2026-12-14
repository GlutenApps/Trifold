import type { Sheet } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import type { LimitedUse } from './definitions';
import { scoreModifier } from './derive';
import { own } from '../own';

/**
 * The SRD classes' limited uses (ADR 0085 §3, "Limited uses come from the definition"): which of
 * a class's features count uses, how many at each level, and the rest that brings them back. The
 * SRD's records name the features but write no counters, so the counts come from the class table
 * where the snapshot has the column (2024: Rages, Second Wind, Channel Divinity, Focus Points,
 * Sorcery Points, Favored Enemy) and from the rules text otherwise.
 *
 * A feature that brings back one use on a short rest and all on a long rest is a long rest one
 * here: a sheet's pips have one rest each, and a player taps one back by hand.
 *
 * The SRD's subclasses have their own (`srdSubclassUses`): a feature used once before a rest, or
 * a number of times by an ability. Not counted: uses spent from a class's pool (Preserve Life
 * spends Channel Divinity), a cost paid in damage (Overchannel), and the 2024 Circle of the
 * Land's Natural Recovery, two once-a-day benefits in one feature.
 */

type Abilities = Sheet['abilities'];

/** One feature's uses: the feature's name, and its count and rest at a level (0: none yet). */
interface UseRule {
  name: string;
  /** From the class table column of this name, when the record has it. */
  column?: string;
  count?(level: number, abilities: Abilities | undefined): number;
  reset: 'short' | 'long' | ((level: number) => 'short' | 'long');
}

/** By level thresholds: [[from level, count], …], ascending. */
const steps =
  (table: ReadonlyArray<readonly [number, number]>) =>
  (level: number): number =>
    table.reduce((n, [from, count]) => (level >= from ? count : n), 0);

/** At least 1: the ability's modifier, as features that use it count. */
const modifierUses = (ability: keyof Abilities) => (_level: number, a: Abilities | undefined) =>
  Math.max(1, a ? scoreModifier(a[ability]) : 1);

const RULES_2024: Readonly<Record<string, readonly UseRule[]>> = {
  barbarian: [{ name: 'Rage', column: 'Rages', reset: 'long' }],
  bard: [
    {
      name: 'Bardic Inspiration',
      count: modifierUses('cha'),
      // Font of Inspiration (5th level): back on a short rest too.
      reset: (level) => (level >= 5 ? 'short' : 'long'),
    },
  ],
  cleric: [
    { name: 'Channel Divinity', column: 'Channel Divinity', reset: 'long' },
    { name: 'Divine Intervention', count: steps([[10, 1]]), reset: 'long' },
  ],
  druid: [
    {
      name: 'Wild Shape',
      count: steps([
        [2, 2],
        [6, 3],
        [17, 4],
      ]),
      reset: 'long',
    },
  ],
  fighter: [
    { name: 'Second Wind', column: 'Second Wind', reset: 'long' },
    {
      name: 'Action Surge',
      count: steps([
        [2, 1],
        [17, 2],
      ]),
      reset: 'short',
    },
    {
      name: 'Indomitable',
      count: steps([
        [9, 1],
        [13, 2],
        [17, 3],
      ]),
      reset: 'long',
    },
  ],
  monk: [
    { name: "Monk's Focus", column: 'Focus Points', reset: 'short' },
    { name: 'Uncanny Metabolism', count: steps([[2, 1]]), reset: 'long' },
  ],
  paladin: [{ name: 'Channel Divinity', column: 'Channel Divinity', reset: 'long' }],
  ranger: [{ name: 'Favored Enemy', column: 'Favored Enemy', reset: 'long' }],
  rogue: [{ name: 'Stroke of Luck', count: steps([[20, 1]]), reset: 'short' }],
  sorcerer: [
    { name: 'Innate Sorcery', count: steps([[1, 2]]), reset: 'long' },
    { name: 'Font of Magic', column: 'Sorcery Points', reset: 'long' },
  ],
  wizard: [{ name: 'Arcane Recovery', count: steps([[1, 1]]), reset: 'long' }],
};

const RULES_2014: Readonly<Record<string, readonly UseRule[]>> = {
  barbarian: [
    {
      name: 'Rage',
      // Unlimited at 20th level: no pips.
      count: (level) =>
        level >= 20
          ? 0
          : steps([
              [1, 2],
              [3, 3],
              [6, 4],
              [12, 5],
              [17, 6],
            ])(level),
      reset: 'long',
    },
  ],
  bard: [
    {
      name: 'Bardic Inspiration',
      count: modifierUses('cha'),
      reset: (level) => (level >= 5 ? 'short' : 'long'),
    },
  ],
  cleric: [
    {
      name: 'Channel Divinity',
      count: steps([
        [2, 1],
        [6, 2],
        [18, 3],
      ]),
      reset: 'short',
    },
    { name: 'Divine Intervention', count: steps([[10, 1]]), reset: 'long' },
  ],
  druid: [{ name: 'Wild Shape', count: steps([[2, 2]]), reset: 'short' }],
  fighter: [
    { name: 'Second Wind', count: steps([[1, 1]]), reset: 'short' },
    {
      name: 'Action Surge',
      count: steps([
        [2, 1],
        [17, 2],
      ]),
      reset: 'short',
    },
    {
      name: 'Indomitable',
      count: steps([
        [9, 1],
        [13, 2],
        [17, 3],
      ]),
      reset: 'long',
    },
  ],
  monk: [{ name: 'Ki', count: (level) => (level >= 2 ? level : 0), reset: 'short' }],
  paladin: [
    {
      name: 'Divine Sense',
      count: (_level, a) => 1 + Math.max(0, a ? scoreModifier(a.cha) : 0),
      reset: 'long',
    },
  ],
  rogue: [{ name: 'Stroke of Luck', count: steps([[20, 1]]), reset: 'short' }],
  sorcerer: [{ name: 'Font of Magic', count: (level) => (level >= 2 ? level : 0), reset: 'long' }],
  wizard: [{ name: 'Arcane Recovery', count: steps([[1, 1]]), reset: 'long' }],
};

/** Once, from the level the subclass gains the feature (a sheet without it gets no pips). */
const once = steps([[1, 1]]);

/** The SRD subclasses' limited uses, by subclass key. */
const SUBCLASS_RULES_2024: Readonly<Record<string, readonly UseRule[]>> = {
  'draconic sorcery': [
    { name: 'Dragon Wings', count: once, reset: 'long' },
    { name: 'Dragon Companion', count: once, reset: 'long' },
  ],
  'fiend patron': [
    { name: "Dark One's Own Luck", count: modifierUses('cha'), reset: 'long' },
    { name: 'Hurl Through Hell', count: once, reset: 'long' },
  ],
  'oath of devotion': [{ name: 'Holy Nimbus', count: once, reset: 'long' }],
  'path of the berserker': [{ name: 'Intimidating Presence', count: once, reset: 'long' }],
  'warrior of the open hand': [
    { name: 'Wholeness of Body', count: modifierUses('wis'), reset: 'long' },
  ],
};

const SUBCLASS_RULES_2014: Readonly<Record<string, readonly UseRule[]>> = {
  'circle of the land': [{ name: 'Natural Recovery', count: once, reset: 'long' }],
  'oath of devotion': [{ name: 'Holy Nimbus', count: once, reset: 'long' }],
  'the fiend': [
    { name: "Dark One's Own Luck", count: once, reset: 'short' },
    { name: 'Hurl Through Hell', count: once, reset: 'long' },
  ],
  'way of the open hand': [{ name: 'Wholeness of Body', count: once, reset: 'long' }],
};

/**
 * An SRD class's limited uses at a level, by its key and edition; undefined for a class this
 * table does not know (a book's class gives its own from its counters). `column` reads the class
 * table, as `ClassOption.column` does.
 */
export function srdUses(
  key: string,
  edition: '2024' | '2014',
  column: (name: string, level: number) => string,
): ((level: number, abilities?: Abilities) => LimitedUse[]) | undefined {
  const rules = own(edition === '2014' ? RULES_2014 : RULES_2024, key);
  return rules ? usesFrom(rules, column) : undefined;
}

/**
 * An SRD subclass's limited uses at a class level, by its key and edition; undefined for a
 * subclass this table does not know. A feature counts only once the sheet has it.
 */
export function srdSubclassUses(
  key: string,
  edition: '2024' | '2014',
): ((level: number, abilities?: Abilities) => LimitedUse[]) | undefined {
  const rules = own(edition === '2014' ? SUBCLASS_RULES_2014 : SUBCLASS_RULES_2024, key);
  return rules ? usesFrom(rules, () => '') : undefined;
}

function usesFrom(
  rules: readonly UseRule[],
  column: (name: string, level: number) => string,
): (level: number, abilities?: Abilities) => LimitedUse[] {
  return (level, abilities) =>
    rules.flatMap((r) => {
      const max = r.column
        ? Number.parseInt(column(r.column, level), 10) || 0
        : (r.count?.(level, abilities) ?? 0);
      if (max < 1) return [];
      return [
        {
          name: r.name,
          max: Math.min(99, max),
          reset: typeof r.reset === 'function' ? r.reset(level) : r.reset,
        },
      ];
    });
}

/**
 * Sets each feature's limited uses to a level's, by the feature's name, keeping those spent (at
 * most the new maximum). Used by the builders at 1st level and by Level up at each level.
 *
 * With several classes (`owner`, rules-character#3) the row is this class's own, or one no class
 * claims (typed by hand); never another class's, whose count stays its own (2024). Under 2014 a
 * feature two classes give is one shared row, and its uses are the larger of their counts.
 */
export function applyUses(
  features: Sheet['features'],
  uses: readonly LimitedUse[],
  owner?: {
    mine(from: string | undefined): boolean;
    others(from: string | undefined): boolean;
    shared: boolean;
  },
): void {
  for (const use of uses) {
    const key = normalizeKey(use.name);
    const rows = features.flatMap((f, i) => (normalizeKey(f.name) === key ? [i] : []));
    const i = owner
      ? (rows.find((r) => owner.mine(features[r]!.from)) ??
        rows.find((r) => !owner.others(features[r]!.from)) ??
        (owner.shared ? rows[0] : undefined))
      : rows[0];
    if (i === undefined) continue;
    const f = features[i]!;
    const max = owner?.shared ? Math.max(use.max, f.uses?.max ?? 0) : use.max;
    features[i] = {
      ...f,
      uses: { max, used: Math.min(f.uses?.used ?? 0, max), reset: use.reset },
    };
  }
}
