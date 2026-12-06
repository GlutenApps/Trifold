import type { Sheet } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import type { LimitedUse } from './definitions';
import { scoreModifier } from './derive';

/**
 * The SRD classes' limited uses (ADR 0085 §3, "Limited uses come from the definition"): which of
 * a class's features count uses, how many at each level, and the rest that brings them back. The
 * SRD's records name the features but write no counters, so the counts come from the class table
 * where the snapshot has the column (2024: Rages, Second Wind, Channel Divinity, Focus Points,
 * Sorcery Points, Favored Enemy) and from the rules text otherwise.
 *
 * A feature that brings back one use on a short rest and all on a long rest is a long rest one
 * here: a sheet's pips have one rest each, and a player taps one back by hand.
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
  const rules = (edition === '2014' ? RULES_2014 : RULES_2024)[key];
  if (!rules) return undefined;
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
 */
export function applyUses(features: Sheet['features'], uses: readonly LimitedUse[]): void {
  for (const use of uses) {
    const key = normalizeKey(use.name);
    const i = features.findIndex((f) => normalizeKey(f.name) === key);
    if (i < 0) continue;
    const f = features[i]!;
    features[i] = {
      ...f,
      uses: { max: use.max, used: Math.min(f.uses?.used ?? 0, use.max), reset: use.reset },
    };
  }
}
