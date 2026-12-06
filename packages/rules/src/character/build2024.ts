import type {
  Ability,
  BackgroundRecord,
  FeatRecord,
  SpeciesRecord,
  SpellRecord,
} from '@trifold/schema';
import { ABILITY_BY_NAME } from '../abilities';
import { normalizeKey } from '../normalizeKey';
import { splitList, type ClassOption } from './definitions';
import { raceSpeed, raceTrait, raceTraitsKept } from './raceTraits';

/**
 * The character builder's rules layer, 2024 (docs/BUILDER.md): typed readings of the bundled
 * SRD 5.2.1 records, and the rules arithmetic the builder needs. Game text stays in the records;
 * a record this cannot read gives null, and the builder leaves that step to the sheet. Classes
 * are read in `definitions`, for both editions; the 2014 builder's own readers are in `build2014`.
 */

/**
 * Starting equipment options, as the SRD writes them for classes and backgrounds:
 * "Choose A or B: (A) …; or (B) 75 GP" → ["A: …", "B: 75 GP"]. Text with no lettered options is
 * one option.
 */
export function equipmentOptions(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\(([A-Z])\)\s*([^;]+?)\s*(?:;\s*(?:or\s*)?|$)/g)) {
    out.push(`${m[1]}: ${m[2]!.replace(/\.$/, '').trim()}`);
  }
  const plain = text.replace(/^\*?choose [^:]*:\*?\s*/i, '').trim();
  return out.length ? out : plain ? [plain] : [];
}

export interface BackgroundOption {
  key: string;
  name: string;
  /** The three abilities its increase can go to. */
  abilities: Ability[];
  /** Its origin feat as written ("Magic Initiate (Cleric)"), and the feat's name alone. */
  feat: string;
  featName: string;
  skills: string[];
  tool: string;
  equipment: string[];
  /**
   * An older (2014) background, used the 2024 way (docs/BUILDER.md, Legacy options): its
   * increase goes to any three abilities and an origin feat is picked; `abilities` and `feat`
   * are empty. Its own features are kept.
   */
  legacy?: boolean;
  features?: Array<{ name: string; text: string }>;
}

/** A background record as the builder reads it; null without its ability scores and feat. */
export function readBackground(record: BackgroundRecord): BackgroundOption | null {
  const trait = (category: string) =>
    record.data.traits.find((t) => t.category === category)?.text.trim() ?? '';
  // A book's background (DATA-FORMATS.md §2.13) puts the value in the trait's name:
  // "Ability Scores: Intelligence, Wisdom, Charisma", "Feat: Magic Initiate (Cleric)".
  const named = (label: RegExp) => {
    for (const t of record.data.traits) {
      const m = new RegExp(`^\\s*(?:${label.source})\\s*:\\s*(.+)$`, 'i').exec(t.name);
      if (m) return m[1]!.trim();
    }
    return '';
  };
  const textOf = (label: RegExp) =>
    record.data.traits.find((t) => label.test(t.name.trim()))?.text.trim() ?? '';
  const abilities = splitList(trait('ability_score') || named(/ability scores?/))
    .map((a) => ABILITY_BY_NAME[a.toLowerCase()])
    .filter((a): a is Ability => !!a);
  const feat = trait('feat') || named(/feat/);
  if (abilities.length !== 3 || !feat) return null;
  return {
    key: record.key,
    name: record.displayName,
    abilities,
    feat,
    featName: feat.replace(/\s*\(.*\)\s*$/, ''),
    skills: splitList(
      trait('skill_proficiency') ||
        named(/skill proficienc(?:y|ies)/) ||
        record.data.proficiency ||
        '',
    ),
    tool: trait('tool_proficiency') || named(/tool proficienc(?:y|ies)/),
    equipment: equipmentOptions(trait('equipment') || textOf(/^(starting )?equipment$/i)),
  };
}

export interface SpeciesOption {
  key: string;
  name: string;
  /** The sizes it can be; a player picks when there are two. */
  sizes: Array<'Small' | 'Medium'>;
  speed: number;
  /** Its traits other than size and speed, as written. */
  traits: Array<{ name: string; text: string }>;
  /** An older (2014) species: its ability score increases are left out, the 2024 way. */
  legacy?: boolean;
}

/** Traits a species' sheet entry leaves out: they are its size, speed and type, or its story. */
const SPECIES_SKIP = /^(description|creature type|size|speed)$/i;

/** "Small or Medium" in text, or a book's size code ("S", "M"), as the sizes a species can be. */
function speciesSizes(...texts: string[]): Array<'Small' | 'Medium'> {
  for (const text of texts) {
    const sizes = (['Small', 'Medium'] as const).filter((s) =>
      new RegExp(`\\b${s}\\b`, 'i').test(text),
    );
    if (sizes.length) return [...sizes];
    const code = text.trim().toUpperCase();
    if (code === 'S') return ['Small'];
    if (code === 'M') return ['Medium'];
  }
  return ['Medium'];
}

export function readSpecies(record: SpeciesRecord): SpeciesOption {
  const sizeTrait = record.data.traits.find((t) => /^size$/i.test(t.name.trim()))?.text ?? '';
  return {
    key: record.key,
    name: record.displayName,
    // A book's Size trait can say "Medium or Small" where its size code says "M".
    sizes: speciesSizes(sizeTrait, record.data.size ?? ''),
    speed: Number(/(\d+)/.exec(record.data.speed ?? '')?.[1] ?? 30),
    traits: record.data.traits
      .filter(
        (t) =>
          t.category !== 'size' &&
          t.category !== 'speed' &&
          t.category !== 'description' &&
          !SPECIES_SKIP.test(t.name.trim()),
      )
      .map((t) => ({ name: t.name, text: t.text })),
  };
}

/**
 * An SRD 5.1 (2014) background used under the 2024 rules: its skills, equipment and features;
 * the increase and the origin feat are the player's to pick.
 */
export function readLegacyBackground(record: BackgroundRecord): BackgroundOption {
  const trait = (category: string) =>
    record.data.traits.find((t) => t.category === category)?.text.trim() ?? '';
  return {
    key: record.key,
    name: record.displayName,
    abilities: [],
    feat: '',
    featName: '',
    skills: splitList(trait('skill_proficiency') || record.data.proficiency || ''),
    tool: trait('tool_proficiency'),
    equipment: trait('equipment') ? [trait('equipment')] : [],
    legacy: true,
    features: record.data.traits
      .filter((t) => t.category === 'feature')
      .map((t) => ({ name: t.name, text: t.text })),
  };
}

/**
 * An SRD 5.1 (2014) species used under the 2024 rules: size and speed read from their traits,
 * its other traits kept, its ability score increases left out. Null for a record with no Speed
 * trait (a subrace, which only adds to its parent).
 */
export function readLegacySpecies(record: SpeciesRecord): SpeciesOption | null {
  // A book's race gives its speed and size as fields (DATA-FORMATS.md §2.11).
  const speed = raceSpeed(record);
  if (!speed || record.data.extra['subspeciesOf']) return null;
  const size = speciesSizes(raceTrait(record, 'size'), record.data.size ?? '')[0]!;
  return {
    key: record.key,
    name: record.displayName,
    sizes: [size],
    speed,
    traits: raceTraitsKept(record),
    legacy: true,
  };
}

export type FeatCategory = 'origin' | 'general' | 'fightingStyle' | 'epicBoon';

/** A feat's category, from its prerequisite as the SRD writes it. */
export function featCategory(record: Pick<FeatRecord, 'data'>): FeatCategory {
  const p = record.data.prerequisite ?? '';
  if (!p.trim()) return 'origin';
  if (/fighting style/i.test(p)) return 'fightingStyle';
  if (/level 19/i.test(p)) return 'epicBoon';
  return 'general';
}

// ---------- ability scores ----------

/** The standard array. */
export const STANDARD_ARRAY: readonly number[] = [15, 14, 13, 12, 10, 8];

/** Point buy: what each score costs, and the budget. */
export const POINT_BUY_COST: Readonly<Record<number, number>> = {
  8: 0,
  9: 1,
  10: 2,
  11: 3,
  12: 4,
  13: 5,
  14: 7,
  15: 9,
};
export const POINT_BUY_BUDGET = 27;

/** Points spent on six scores, or null when one is outside 8–15. */
export function pointBuySpent(scores: readonly number[]): number | null {
  let total = 0;
  for (const s of scores) {
    const cost = POINT_BUY_COST[s];
    if (cost === undefined) return null;
    total += cost;
  }
  return total;
}

/** One rolled score: four d6, the lowest dropped. `d6` is the die to roll. */
export function rollAbilityScore(d6: () => number): { score: number; dice: number[] } {
  const dice = [d6(), d6(), d6(), d6()];
  const sorted = [...dice].sort((a, b) => a - b);
  return { score: sorted[1]! + sorted[2]! + sorted[3]!, dice };
}

/**
 * The background's increase (2024): +2 to one of its abilities and +1 to another, or +1 to all
 * three; no score above 20.
 */
export function withBackgroundIncrease(
  scores: Readonly<Record<Ability, number>>,
  increase: { plus2: Ability; plus1: Ability } | { all: readonly Ability[] },
): Record<Ability, number> {
  const out = { ...scores };
  const add = (a: Ability, n: number) => (out[a] = Math.min(20, out[a] + n));
  if ('all' in increase) for (const a of increase.all) add(a, 1);
  else {
    add(increase.plus2, 2);
    add(increase.plus1, 1);
  }
  return out;
}

// ---------- hit points and spell slots ----------

/** Hit points at 1st level: the hit die's maximum plus the Constitution modifier, at least 1. */
export function hitPointsAtFirstLevel(hitDie: number, conMod: number): number {
  return Math.max(1, hitDie + conMod);
}

/** The fixed hit points a level after the first gives: half the die plus one, plus Con. */
export function fixedHitPointsPerLevel(hitDie: number, conMod: number): number {
  return Math.max(1, hitDie / 2 + 1 + conMod);
}

/** How many cantrips and prepared spells a class has at a level, from its table; 0 for none. */
export function spellCounts(
  option: Pick<ClassOption, 'column'>,
  level: number,
): { cantrips: number; prepared: number } {
  return {
    cantrips: Number(option.column('Cantrips', level)) || 0,
    prepared: Number(option.column('Prepared Spells', level)) || 0,
  };
}

/**
 * Whether a spell is on a class's list. The SRD names the classes; a book's spell names them
 * with edition tags and adds subclass and school entries (DATA-FORMATS.md §2.7): "Cleric [5.5e]",
 * "Cleric [5.5e] (Life Domain)", "School: Enchantment". Only a plain class entry counts.
 */
export function spellOnClassList(spell: Pick<SpellRecord, 'data'>, className: string): boolean {
  const want = normalizeKey(className);
  return (spell.data.classes ?? []).some(
    (entry) => !/[:(]/.test(entry.replace(/\[[^\]]*\]/g, '')) && normalizeKey(entry) === want,
  );
}
