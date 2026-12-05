import type {
  Ability,
  BackgroundRecord,
  ClassRecord,
  FeatRecord,
  Sheet,
  SheetRef,
  SpeciesRecord,
  SpellRecord,
} from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { SUBCLASS_FEATURE_2014 } from './build2014';
import { srdChoices, type ChoiceContext } from './srdChoices';
import { srdUses } from './srdUses';

/**
 * The character builder's rules layer, 2024 (docs/BUILDER.md): typed readings of the bundled
 * SRD 5.2.1 records, and the rules arithmetic the builder needs. Game text stays in the records;
 * a record this cannot read gives null, and the builder leaves that step to the sheet. Keyed by
 * edition: the 2014 builder adds its own readers beside these.
 */

const ABILITY_BY_NAME: Readonly<Record<string, Ability>> = {
  strength: 'str',
  dexterity: 'dex',
  constitution: 'con',
  intelligence: 'int',
  wisdom: 'wis',
  charisma: 'cha',
};

/** "Insight and Religion", "A, B, and C" → ["Insight", "Religion"], ["A", "B", "C"]. */
export function splitList(text: string): string[] {
  return text
    .split(/,|\band\b/)
    .map((s) => s.trim())
    .filter(Boolean);
}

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

/** Gold in an option's text: "…, and 15 GP" → 15; "75 GP" → 75. */
export function optionGold(option: string): number {
  return Number(/(\d+)\s*GP\b/i.exec(option)?.[1] ?? 0);
}

export type CasterType = 'FULL' | 'HALF' | 'PACT' | 'NONE';

/** A feature's limited uses at a level, from a book's counters (ADR 0085): Rage, 3, long rest. */
export interface LimitedUse {
  name: string;
  max: number;
  reset: 'short' | 'long';
}

/** One option of a choice feature: its name and text, and the feat it is, for a Fighting Style feat. */
export interface ChoiceOptionItem {
  name: string;
  text: string;
  ref?: SheetRef;
}

/** A choice a class feature asks for, with its options (ADR 0085): Divine Order, Protector or Thaumaturge. */
export interface ChoiceFeature {
  feature: string;
  options: ChoiceOptionItem[];
  /** How many options to pick; 1 when absent. */
  choose?: number;
  /**
   * What a pick does: `expertise` marks a skill, `weapon` names a weapon on the feature; absent,
   * it adds a feature "<Feature>: <Option>".
   */
  of?: 'expertise' | 'weapon';
}

export interface ClassOption {
  key: string;
  name: string;
  hitDie: number;
  saves: Ability[];
  /** How many skills to choose, and from which; `any` is any skill. */
  skills: { choose: number; from: string[] | 'any' };
  armor: string;
  weapons: string;
  tools: string;
  /** Starting equipment options ("A: …"). */
  equipment: string[];
  /** An SRD 5.1 class's equipment lines, each a choice ("(a) … or (b) …") or a fixed item. */
  equipmentLines?: string[];
  primaryAbility: string;
  casterType: CasterType;
  /**
   * The ability its record says it casts with (a book's `<spellAbility>`). A class that casts
   * nothing itself may still carry one for a casting subclass: read it through
   * `castingAbilityOf`, which asks whether the class casts.
   */
  castingAbility?: Ability;
  /** The level the class's subclass is chosen at, read from its "<Class> Subclass" feature. */
  subclassLevel: number | null;
  /** Levels that grant an ability score improvement or a feat. */
  asiLevels: number[];
  /** A class table column's value at a level ("Cantrips", "Prepared Spells"), or ''. */
  column(name: string, level: number): string;
  /** The class's own features gained at a level. */
  features(level: number): Array<{ name: string; text: string }>;
  /**
   * Its own slot table, by slot level (1st first), from a book that writes one (ADR 0085): it
   * wins over the caster type's table. Absent for the SRD's classes.
   */
  slots?(level: number): number[];
  /** The book it comes from, as the record names it, for Level up and the builder to show. */
  book?: string;
  /** The compendium source of its record. */
  sourceId?: string;
  /**
   * Limited uses at a level (ADR 0085): from a book's counters, or for the SRD's classes from
   * `srdUses`. Some counts follow an ability (Bardic Inspiration): `abilities` gives the scores.
   */
  uses?(level: number, abilities?: Sheet['abilities']): LimitedUse[];
  /**
   * Choice features a level asks for (ADR 0085): from a book that writes their options, or for
   * the SRD's classes from `srdChoices`, whose options can come from `context`.
   */
  choices?(level: number, context?: ChoiceContext): ChoiceFeature[];
}

/** A class record as the builder reads it; null when it has no core traits (manual entry). */
export function readClass(record: ClassRecord): ClassOption | null {
  const d = record.data;
  if (!d.hd || d.numSkills === undefined || d.extra['subclassOf']) return null;
  const parts = splitList(d.proficiency ?? '').flatMap((p) => p.split(/\s*,\s*/));
  const saves = parts.map((p) => ABILITY_BY_NAME[p.toLowerCase()]).filter((a): a is Ability => !!a);
  const skillsFrom = parts.filter((p) => !ABILITY_BY_NAME[p.toLowerCase()]);
  const caster = (d.extra['casterType']?.[0] ?? 'NONE').toUpperCase();
  // "Wisdom" or "wis", as books write it.
  const said = (d.spellAbility ?? '').trim().toLowerCase();
  const castingAbility =
    ABILITY_BY_NAME[said] ?? Object.values(ABILITY_BY_NAME).find((a) => a === said);
  const column = (name: string, level: number) => d.extra[`table:${name}`]?.[level - 1] ?? '';
  const edition = record.edition === '2014' ? '2014' : '2024';
  const uses = srdUses(record.key, edition, column);
  const choices = srdChoices(record.key, edition, column, (name) => {
    const key = normalizeKey(name);
    for (const l of d.levels) {
      const f = l.features.find((x) => normalizeKey(x.name) === key);
      if (f) return f.text;
    }
    return '';
  });
  // Every 2024 class picks its subclass at 3rd level; a record that does not say so (the
  // snapshot's Bard has no 3rd-level features) still gets it there.
  const subclassLevel =
    d.levels.find((l) =>
      l.features.some(
        (f) => /\bsubclass(es)?$/i.test(f.name) || SUBCLASS_FEATURE_2014.test(f.name),
      ),
    )?.level ?? (record.edition === '2024' ? 3 : null);
  return {
    key: record.key,
    name: record.displayName,
    hitDie: d.hd,
    saves,
    skills: { choose: d.numSkills, from: d.extra['anySkills'] ? 'any' : skillsFrom },
    armor: d.armor ?? '',
    weapons: d.weapons ?? '',
    tools: d.tools ?? '',
    equipment: d.extra['equipment'] ?? [],
    equipmentLines: d.extra['equipmentChoices'] ?? [],
    primaryAbility: d.extra['primaryAbility']?.[0] ?? '',
    casterType: (['FULL', 'HALF', 'PACT'].includes(caster) ? caster : 'NONE') as CasterType,
    ...(castingAbility ? { castingAbility } : {}),
    subclassLevel,
    asiLevels: d.levels.filter((l) => l.scoreImprovement).map((l) => l.level),
    column,
    ...(uses ? { uses } : {}),
    ...(choices ? { choices } : {}),
    features: (level) =>
      (d.levels.find((l) => l.level === level)?.features ?? []).map((f) => ({
        name: f.name,
        text: f.text,
      })),
    ...(record.sourceBook ? { book: record.sourceBook } : {}),
    sourceId: record.sourceId,
  };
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

/** Traits of an SRD 5.1 species that the 2024 way leaves out or handles elsewhere. */
const LEGACY_SPECIES_SKIP =
  /^(description|ability score increase|age|alignment|size|speed|languages)$/i;

/**
 * An SRD 5.1 (2014) species used under the 2024 rules: size and speed read from their traits,
 * its other traits kept, its ability score increases left out. Null for a record with no Speed
 * trait (a subrace, which only adds to its parent).
 */
export function readLegacySpecies(record: SpeciesRecord): SpeciesOption | null {
  const text = (name: string) =>
    record.data.traits.find((t) => t.name.toLowerCase() === name)?.text ?? '';
  // A book's race gives its speed and size as fields (DATA-FORMATS.md §2.11).
  const speed = Number(
    /(\d+)\s*feet/i.exec(text('speed'))?.[1] ?? /^\s*(\d+)/.exec(record.data.speed ?? '')?.[1] ?? 0,
  );
  if (!speed || record.data.extra['subspeciesOf']) return null;
  const size = speciesSizes(text('size'), record.data.size ?? '')[0]!;
  return {
    key: record.key,
    name: record.displayName,
    sizes: [size],
    speed,
    traits: record.data.traits
      .filter((t) => !LEGACY_SPECIES_SKIP.test(t.name) && t.category !== 'description')
      .map((t) => ({ name: t.name, text: t.text })),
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

/** Spell slots by slot level (index 0 is 1st level) for full casters, by class level. */
const FULL_CASTER: readonly (readonly number[])[] = [
  [2],
  [3],
  [4, 2],
  [4, 3],
  [4, 3, 2],
  [4, 3, 3],
  [4, 3, 3, 1],
  [4, 3, 3, 2],
  [4, 3, 3, 3, 1],
  [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 2, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 1, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 1, 1, 1],
  [4, 3, 3, 3, 3, 2, 2, 1, 1],
];

/** The same for half casters (2024: slots from 1st level). */
const HALF_CASTER: readonly (readonly number[])[] = [
  [2],
  [2],
  [3],
  [3],
  [4, 2],
  [4, 2],
  [4, 3],
  [4, 3],
  [4, 3, 2],
  [4, 3, 2],
  [4, 3, 3],
  [4, 3, 3],
  [4, 3, 3, 1],
  [4, 3, 3, 1],
  [4, 3, 3, 2],
  [4, 3, 3, 2],
  [4, 3, 3, 3, 1],
  [4, 3, 3, 3, 1],
  [4, 3, 3, 3, 2],
  [4, 3, 3, 3, 2],
];

/**
 * A class's spell slots at a level, by slot level (index 0 is 1st). A Pact Magic class's come
 * from its own table columns ("Spell Slots" of "Slot Level"); a non-caster has none.
 */
export function spellSlots(
  option: Pick<ClassOption, 'casterType' | 'column' | 'slots'>,
  level: number,
): number[] {
  const l = Math.min(20, Math.max(1, level));
  if (option.slots) return option.slots(l);
  if (option.casterType === 'FULL') return [...FULL_CASTER[l - 1]!];
  if (option.casterType === 'HALF') return [...HALF_CASTER[l - 1]!];
  if (option.casterType === 'PACT') {
    const count = Number(option.column('Spell Slots', l)) || 0;
    const slotLevel = Number(/(\d+)/.exec(option.column('Slot Level', l))?.[1] ?? 0);
    if (!count || !slotLevel) return [];
    const out = Array<number>(slotLevel).fill(0);
    out[slotLevel - 1] = count;
    return out;
  }
  return [];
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

/** The highest spell level a class can prepare at a level: its highest slot, or 0. */
export function maxSpellLevel(
  option: Pick<ClassOption, 'casterType' | 'column'>,
  level: number,
): number {
  return spellSlots(option, level).length;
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
