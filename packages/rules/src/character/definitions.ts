import {
  ABILITIES,
  type Ability,
  type CharacterEdition,
  type ClassRecord,
  type Sheet,
  type SheetRef,
} from '@trifold/schema';
import { abilityByName } from '../abilities';
import { normalizeKey } from '../normalizeKey';
import { clampLevel } from '../numbers';
import { SUBCLASS_FEATURE_2014, castingAbility2014, spellSlots2014 } from './build2014';
import {
  srdChoices,
  srdSubclassChoices,
  srdSubclassSwaps,
  srdSwaps,
  type ChoiceContext,
  type ChoiceSwap,
} from './srdChoices';
import { srdSubclassUses, srdUses } from './srdUses';

/**
 * Class and subclass definitions, for either edition (docs/BUILDER.md, ADR 0085): the options the
 * builders, Level up and the rules check read from class records, how a sheet's class row finds
 * its own, and the spell slots and casting ability a class has. Game text stays in the records; a
 * record this cannot read gives null. What only one edition's builder reads is in `build2024` and
 * `build2014`.
 */

/** "Insight and Religion", "A, B, and C" → ["Insight", "Religion"], ["A", "B", "C"]. */
export function splitList(text: string): string[] {
  return text
    .split(/,|\band\b/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The heading a level lists to say a subclass is picked there, not a feature of its own: by its
 * 2024 name ("Fighter Subclass") or its SRD 5.1 one ("Martial Archetype"). One rule for the
 * definitions, imported classes, Level up and the rules check.
 */
export function isSubclassHeading(name: string): boolean {
  const n = name.trim();
  return /\bsubclass(es)?$/i.test(n) || SUBCLASS_FEATURE_2014.test(n);
}

/** Class features that are a choice or a heading, besides the subclass heading. */
const CHOICE_OR_HEADING =
  /^(ability score improvements?|epic boon|spellcasting|pact magic|subclass features?|hit points|proficiencies|equipment|fighting style|weapon mastery|expertise|metamagic|mystic arcanum|eldritch invocations?|pact boon|magical secrets)$/i;

/**
 * Whether a class feature is a choice or a heading rather than something a sheet lists by that
 * name: a sheet names what was chosen (a fighting style's feat, the expertise skills, the
 * subclass).
 */
export function isNotListed(name: string): boolean {
  return CHOICE_OR_HEADING.test(name.trim()) || isSubclassHeading(name);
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
  /** Can be picked again ("Repeatable", an Eldritch Invocation's). */
  repeatable?: true;
  /** What the option's "Prerequisite" line asks: a class level, other options held. */
  prerequisite?: { level?: number; options?: string[] };
}

/** A choice a class feature asks for, with its options (ADR 0085): Divine Order, Protector or Thaumaturge. */
export interface ChoiceFeature {
  feature: string;
  options: ChoiceOptionItem[];
  /** How many options to pick; 1 when absent. */
  choose?: number;
  /**
   * What a pick does: `expertise` marks a skill, `skill` makes the character proficient in one,
   * `weapon` names a weapon on the feature; absent, it adds a feature "<Feature>: <Option>".
   */
  of?: 'expertise' | 'skill' | 'weapon';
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
  /** Choices whose picks can be changed later (2024: Weapon Mastery, a Fighter's Fighting Style). */
  swaps?(context?: ChoiceContext): ChoiceSwap[];
}

/** A class record as the builder reads it; null when it has no core traits (manual entry). */
export function readClass(record: ClassRecord): ClassOption | null {
  const d = record.data;
  if (!d.hd || d.numSkills === undefined || d.extra['subclassOf']) return null;
  const parts = splitList(d.proficiency ?? '').flatMap((p) => p.split(/\s*,\s*/));
  const saves = parts.map((p) => abilityByName(p.toLowerCase())).filter((a): a is Ability => !!a);
  const skillsFrom = parts.filter((p) => !abilityByName(p.toLowerCase()));
  const caster = (d.extra['casterType']?.[0] ?? 'NONE').toUpperCase();
  // "Wisdom" or "wis", as books write it.
  const said = (d.spellAbility ?? '').trim().toLowerCase();
  const castingAbility = abilityByName(said) ?? ABILITIES.find((a) => a === said);
  const column = (name: string, level: number) => d.extra[`table:${name}`]?.[level - 1] ?? '';
  const edition = record.edition === '2014' ? '2014' : '2024';
  const uses = srdUses(record.key, edition, column);
  const featureText = (name: string) => {
    const key = normalizeKey(name);
    for (const l of d.levels) {
      const f = l.features.find((x) => normalizeKey(x.name) === key);
      if (f) return f.text;
    }
    // An option list belongs to no level (the Metamagic and Eldritch Invocation options).
    for (const [k, v] of Object.entries(d.extra)) {
      if (k.startsWith('options:') && normalizeKey(k.slice('options:'.length)) === key) {
        return v.join('\n\n');
      }
    }
    return '';
  };
  const choices = srdChoices(record.key, edition, column, featureText);
  const swaps = srdSwaps(record.key, edition, featureText);
  // Every 2024 class picks its subclass at 3rd level; a record that does not say so (the
  // snapshot's Bard has no 3rd-level features) still gets it there.
  const subclassLevel =
    d.levels.find((l) => l.features.some((f) => isSubclassHeading(f.name)))?.level ??
    (record.edition === '2024' ? 3 : null);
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
    ...(swaps ? { swaps } : {}),
    features: (level) =>
      (d.levels.find((l) => l.level === level)?.features ?? []).map((f) => ({
        name: f.name,
        text: f.text,
      })),
    ...(record.sourceBook ? { book: record.sourceBook } : {}),
    sourceId: record.sourceId,
  };
}

export interface SubclassOption {
  key: string;
  name: string;
  /** The class it belongs to, by name. */
  of: string;
  features(level: number): Array<{ name: string; text: string }>;
  /** A casting subclass's slot table, from a book that writes one (ADR 0085). */
  slots?(level: number): number[];
  /** The book it comes from, as the record or its declaration names it. */
  book?: string;
  /** The compendium source of its record. */
  sourceId?: string;
  /**
   * Its own limited uses at a level (ADR 0085): from a book's counters, or for the SRD's
   * subclasses from `srdSubclassUses`.
   */
  uses?(level: number, abilities?: Sheet['abilities']): LimitedUse[];
  /**
   * Its own choice features at a class level (ADR 0085): for the SRD's subclasses, from
   * `srdSubclassChoices`, whose options can come from `context`.
   */
  choices?(level: number, context?: ChoiceContext): ChoiceFeature[];
  /** Choices whose picks can be changed later (the 2024 Hunter's options). */
  swaps?(context?: ChoiceContext): ChoiceSwap[];
}

/** A subclass record (a class record with `subclassOf`) as Level up reads it. */
export function readSubclass(record: ClassRecord): SubclassOption | null {
  const of = record.data.extra['subclassOf']?.[0];
  if (!of) return null;
  const edition = record.edition === '2014' ? '2014' : '2024';
  const uses = srdSubclassUses(record.key, edition);
  const featureText = (name: string) => {
    const key = normalizeKey(name);
    for (const l of record.data.levels) {
      const f = l.features.find((x) => normalizeKey(x.name) === key);
      if (f) return f.text;
    }
    return '';
  };
  const choices = srdSubclassChoices(record.key, edition, featureText);
  const swaps = srdSubclassSwaps(record.key, edition, featureText);
  return {
    key: record.key,
    name: record.displayName,
    of,
    features: (level) =>
      (record.data.levels.find((l) => l.level === level)?.features ?? []).map((f) => ({
        name: f.name,
        text: f.text,
      })),
    ...(uses ? { uses } : {}),
    ...(choices ? { choices } : {}),
    ...(swaps ? { swaps } : {}),
    ...(record.sourceBook ? { book: record.sourceBook } : {}),
    sourceId: record.sourceId,
  };
}

/** The classes and subclasses a character's rules are read from. */
export interface ClassDefinitions {
  classes: readonly ClassOption[];
  subclasses: readonly SubclassOption[];
}

/** A sheet's class row's definition, by its record's key or its name. */
export function findClass(
  c: Pick<Sheet['classes'][number], 'name' | 'ref'>,
  defs: Pick<ClassDefinitions, 'classes'>,
): ClassOption | undefined {
  const keys = [c.ref?.key, normalizeKey(c.name)].filter((k): k is string => !!k);
  return defs.classes.find((o) => keys.includes(o.key) || keys.includes(normalizeKey(o.name)));
}

/** A class's subclass by the name a sheet gives it; a name in brackets may be left off. */
export function findSubclass(
  cls: Pick<ClassOption, 'name'>,
  name: string,
  defs: Pick<ClassDefinitions, 'subclasses'>,
): SubclassOption | undefined {
  const key = normalizeKey(name);
  if (!key) return undefined;
  return defs.subclasses.find(
    (s) => normalizeKey(s.of) === normalizeKey(cls.name) && normalizeKey(s.name) === key,
  );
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
  const l = clampLevel(level);
  if (option.slots) return option.slots(l);
  if (option.casterType === 'FULL') return [...FULL_CASTER[l - 1]!];
  if (option.casterType === 'HALF') return [...HALF_CASTER[l - 1]!];
  if (option.casterType === 'PACT') {
    const count = Number(option.column('Spell Slots', l)) || 0;
    // A class that gives the count and no Slot Level column follows the usual pact steps.
    const slotLevel =
      Number(/(\d+)/.exec(option.column('Slot Level', l))?.[1] ?? 0) ||
      Math.min(5, Math.ceil(l / 2));
    if (!count) return [];
    const out = Array<number>(slotLevel).fill(0);
    out[slotLevel - 1] = count;
    return out;
  }
  return [];
}

/**
 * A class's own slots at a level under an edition's rules, as a single-classed character has
 * them: `spellSlots`, or for 2014 what `spellSlots2014` makes of them.
 */
export function classSlots(
  option: Pick<ClassOption, 'casterType' | 'column' | 'slots'>,
  level: number,
  edition: CharacterEdition,
): number[] {
  const slots = spellSlots(option, level);
  return edition === '2014' ? spellSlots2014(option, level, slots) : slots;
}

/** The highest spell level a class can prepare at a level: its highest slot, or 0. */
export function maxSpellLevel(
  option: Pick<ClassOption, 'casterType' | 'column' | 'slots'>,
  level: number,
  edition: CharacterEdition = '2024',
): number {
  return classSlots(option, level, edition).length;
}

/**
 * The ability a caster casts with: the last ability its primary ability names ("Strength and
 * Charisma" → Charisma for a Paladin, "Wisdom" for a Cleric). Null for a class that casts none.
 */
export function spellcastingAbilityOf(
  option: Pick<ClassOption, 'casterType' | 'primaryAbility'>,
): Ability | null {
  if (option.casterType === 'NONE') return null;
  const named = option.primaryAbility
    .split(/,|\band\b|\bor\b/)
    .map((s) => abilityByName(s.trim().toLowerCase()))
    .filter((a): a is Ability => !!a);
  return named.at(-1) ?? null;
}

/**
 * The ability a class casts with, for either edition. A record that names one is believed when
 * the class casts (a book's class by any name); otherwise the edition's own reading stands:
 * the primary ability for 2024, the SRD 5.1 class's by name for 2014.
 */
export function castingAbilityOf(
  option: Pick<ClassOption, 'name' | 'casterType' | 'primaryAbility' | 'castingAbility'>,
  edition: '2024' | '2014',
): Ability | null {
  if (option.casterType !== 'NONE' && option.castingAbility) return option.castingAbility;
  return edition === '2014' ? castingAbility2014(option.name) : spellcastingAbilityOf(option);
}
