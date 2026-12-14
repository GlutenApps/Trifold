import {
  ABILITIES,
  type Ability,
  type CharacterBuild,
  type CharacterEdition,
  type Sheet,
  type SheetRef,
  type Skill,
} from '@trifold/schema';
import { abilitiesInText } from '../abilities';
import { normalizeKey } from '../normalizeKey';
import { clamp } from '../numbers';
import { featureRow, spellRow } from './buildShared';
import {
  castingAbilityOf,
  classSlots,
  findClass,
  findSubclass,
  isSubclassHeading,
  type ClassOption,
  type SubclassOption,
} from './definitions';
import { characterLevel, hpLogFromSheet, scoreModifier, withWorkedOutMaxHp } from './derive';
import {
  castsOutsideMulticlassRules,
  multiclassSlotParts,
  type ClassAtLevel,
  type OutsideCaster,
} from './multiclass';
import { withClassAbilities } from './classCasting';
import { withMulticlassGain, type MulticlassGain } from './multiclassProficiencies';
import { newRowId, type NewRowId } from './rowId';
import { applyPicks, applySwap, type ChoicePick, type SwapPick } from './srdChoices';
import { applyUses } from './srdUses';
import { withPactUsed } from './resources';

/**
 * Level up for a character the guided builder made (docs/BUILDER.md): one level in its class,
 * with the hit points gained, the new features, the subclass at its level, an ability score
 * improvement or a feat at ASI levels, and the spells picked; spell slots follow the class.
 * Pure: the screens gather the choices, this writes the sheet and the build record.
 */

/**
 * An ability score improvement: +2 to one, or +1 to two; or a feat instead, with the ability
 * its own increase raises when it has one (ADR 0085).
 */
export type Improvement =
  | { kind: 'plus2'; ability: Ability }
  | { kind: 'plus1'; abilities: [Ability, Ability] }
  | { kind: 'feat'; feat: SheetRef; text: string; ability?: Ability; max?: number };

/**
 * A feat's own ability increase, read from its text (ADR 0085): "Increase your Strength or
 * Dexterity score by 1, to a maximum of 20" gives those two; "Increase one ability score of your
 * choice by 1" gives all six. The cap is the text's, 20 when it names none. Null for a feat
 * whose text raises no score by 1, and for the Ability Score Improvement feat's own +2.
 */
export function featIncrease(text: string): { abilities: Ability[]; max: number } | null {
  const m =
    /increase (your [a-z ,]+? scores?|one ability score of your choice) by 1\b([^.]*)/i.exec(text);
  if (!m) return null;
  const which = m[1]!.toLowerCase();
  const abilities = which.startsWith('one ability') ? [...ABILITIES] : abilitiesInText(which);
  if (!abilities.length) return null;
  const max = Number(/maximum of (\d+)/i.exec(m[2] ?? '')?.[1] ?? 20);
  return { abilities, max };
}

/** The scores after an improvement; none above 20, or a feat's own cap. */
export function improvedAbilities(
  abilities: Readonly<Record<Ability, number>>,
  imp: Improvement | undefined,
): Record<Ability, number> {
  const out = { ...abilities };
  const raise = (a: Ability, n: number, cap = 20) => (out[a] = Math.min(cap, out[a] + n));
  if (imp?.kind === 'plus2') raise(imp.ability, 2);
  if (imp?.kind === 'plus1') imp.abilities.forEach((a) => raise(a, 1));
  if (imp?.kind === 'feat' && imp.ability) raise(imp.ability, 1, imp.max ?? 20);
  return out;
}

/**
 * Hit points a Constitution change adds at a level (ADR 0085): its modifier's change for every
 * level, the new one included, since the level's own hit points used the old modifier.
 */
export function constitutionHitPoints(
  before: Readonly<Record<Ability, number>>,
  after: Readonly<Record<Ability, number>>,
  level: number,
): number {
  return (scoreModifier(after.con) - scoreModifier(before.con)) * level;
}

export interface LevelUpChoices {
  sheet: Sheet;
  build: CharacterBuild;
  /** The class the level is in: one of the sheet's, or a new one (ADR 0085 item 6). */
  cls: ClassOption;
  /** That class's ref; the log's starting class when absent. */
  classRef?: SheetRef;
  /**
   * The definitions of the character's other classes and their subclasses, for the spell slots
   * of several classes; one with a single class needs none.
   */
  definitions?: { classes: readonly ClassOption[]; subclasses?: readonly SubclassOption[] };
  /** The subclass, picked at the class's subclass level (and kept after). */
  subclass?: { option: SubclassOption; ref: SheetRef };
  /** Hit points this level gives (fixed or rolled, Constitution included). */
  hitPoints: number;
  /**
   * The die's result for the level, before Constitution: the fixed value or the roll. Absent,
   * it is worked back from `hitPoints`.
   */
  roll?: number;
  improvement?: Improvement;
  /** Cantrips and prepared spells added this level. */
  spells?: ReadonlyArray<{ ref: SheetRef; level: number }>;
  /**
   * The options picked for the level's choice features (ADR 0085), one entry per option: a
   * feature that asks for two has two.
   */
  picks?: readonly ChoicePick[];
  /** Picks replaced at this level (ADR 0085): a 2024 Fighter's Fighting Style. */
  swaps?: readonly SwapPick[];
  /**
   * A new class's proficiencies (ADR 0085 item 6), with the skill and tool the player picked;
   * given only on the first level in a class that is not the starting one.
   */
  multiclass?: { gain: MulticlassGain; skill?: Skill; tool?: string };
  /** Makes the ids of the sheet's new rows; Trifold passes `ulid` (see `NewRowId`). */
  newId?: NewRowId;
}

/**
 * Whether a feature a level lists is a choice made here and not a feature to keep on a sheet:
 * the ability score improvement, and the heading that says to pick a subclass, by its 2024 name
 * ("Fighter Subclass") or its SRD 5.1 one ("Martial Archetype"). The sheet names what was chosen.
 */
export const isChoiceFeature = (name: string): boolean =>
  /^ability score improvement$/i.test(name.trim()) || isSubclassHeading(name);

/**
 * The log Level up keeps, for a character that has none (ADR 0085 §4): the class and subclass
 * by ref, and the level and max HP the sheet has now as where it starts. Nothing on the sheet
 * changes; features already on it are not added again. A character with several classes names
 * the one it started in as `cls`, and the rest as `others` (ADR 0085 item 6).
 */
export function logFromSheet(
  sheet: Pick<Sheet, 'classes' | 'maxHp'>,
  edition: CharacterEdition,
  cls: SheetRef,
  subclass?: SheetRef,
  others?: ReadonlyArray<{ class: SheetRef; subclass?: SheetRef }>,
): CharacterBuild {
  return {
    edition,
    class: cls,
    size: 'Medium',
    asImported: {
      level: characterLevel(sheet),
      maxHp: clamp(sheet.maxHp, 1, 999),
    },
    classSkills: [],
    hitPoints: [],
    improvements: [],
    ...(subclass ? { subclass } : {}),
    ...(others?.length ? { classes: others.map((o) => ({ ...o })) } : {}),
  };
}

/**
 * The log Level up follows: the character's, while the sheet still has the class the log
 * started in and every other class the log names. A sheet whose classes were changed by hand
 * no longer fits it, and Level up builds a new one.
 */
export function currentLog(
  sheet: Pick<Sheet, 'classes'>,
  build: CharacterBuild | undefined,
): CharacterBuild | undefined {
  const named = sheet.classes.filter((c) => normalizeKey(c.name));
  if (!build || !named.some((r) => sameClass(r, build.class))) return undefined;
  const all = (build.classes ?? []).every((c) => named.some((r) => sameClass(r, c.class)));
  return all ? build : undefined;
}

/**
 * Why Level up cannot add a level to a character (ADR 0085 §4), or null when it can: the sheet
 * names no class, is at 20th level, or has no class its books define. A character with several
 * classes levels up in any of them its books define (ADR 0085 item 6).
 */
export function levelUpBlocked(
  sheet: Pick<Sheet, 'classes'>,
  build: CharacterBuild | undefined,
  classes: readonly ClassOption[],
): string | null {
  const named = sheet.classes.filter((c) => normalizeKey(c.name));
  if (named.length === 0) return 'Give the character a class first.';
  if (characterLevel(sheet) >= 20) return 'This character is at 20th level.';
  const log = currentLog(sheet, build);
  const rows = named.length === 1 && log ? [{ name: log.class.name, ref: log.class }] : named;
  if (rows.some((row) => findClass(row, { classes }))) return null;
  const names = rows.map((r) => r.name.trim());
  return names.length === 1
    ? `Level up needs the ${names[0]} class, which isn't in this character's books. Add the level by hand.`
    : `Level up needs the ${names.slice(0, -1).join(', ')} or ${names.at(-1)} class, none of which is in this character's books. Add the level by hand.`;
}

/** The level a log starts at: where it was built from a sheet, or 1 for the builder's. */
const logStart = (build: CharacterBuild) => build.asImported?.level ?? 1;

const sameRef = (a: SheetRef, b: SheetRef) =>
  a.key === b.key || (!!normalizeKey(a.name) && normalizeKey(a.name) === normalizeKey(b.name));

/** The sheet's class row is the class the reference names, by key or by name. */
export const sameClass = (row: Sheet['classes'][number] | undefined, ref: SheetRef) =>
  !!row &&
  (row.ref?.key === ref.key || normalizeKey(row.name) === normalizeKey(ref.name)) &&
  !!normalizeKey(row.name);

/**
 * The levels Level up added that a new sheet does not have (ADR 0085 §4, Update from PDF), by
 * class: its name and the class levels, Fighter 4 and 5. None for a character with no log,
 * since nothing was added here.
 */
export function levelsReplaced(
  oldSheet: Pick<Sheet, 'classes'>,
  build: CharacterBuild | undefined,
  newSheet: Pick<Sheet, 'classes'>,
): Array<{ name: string; levels: number[] }> {
  if (!build) return [];
  // The class of each level the log added, oldest first.
  const added = build.levelClasses ?? build.hitPoints.map(() => build.class.key);
  const out: Array<{ name: string; levels: number[] }> = [];
  for (const ref of [build.class, ...(build.classes ?? []).map((c) => c.class)]) {
    const old = oldSheet.classes.find((r) => sameClass(r, ref));
    if (!old) continue;
    const here = added.filter((k) => k === ref.key).length;
    const kept = newSheet.classes.find((r) => sameClass(r, ref))?.level ?? 0;
    const levels: number[] = [];
    for (let l = Math.max(kept + 1, old.level - here + 1); l <= old.level; l += 1) levels.push(l);
    if (levels.length) out.push({ name: old.name.trim() || ref.name, levels });
  }
  return out;
}

/**
 * A log kept in step with a sheet that replaced the one it was built on (ADR 0085 §4): what the
 * new sheet still agrees with is kept, with its picks; a log that no longer fits it (another
 * class, another edition, several classes) is dropped, and Level up builds a new one from the
 * sheet on first use.
 */
export function rebuildLog(
  build: CharacterBuild | undefined,
  newSheet: Pick<Sheet, 'classes' | 'maxHp'>,
  edition: CharacterEdition,
): CharacterBuild | undefined {
  if (!build || build.edition !== edition) return undefined;
  const named = newSheet.classes.filter((c) => normalizeKey(c.name));
  const row = named.find((r) => sameClass(r, build.class));
  if (!row) return undefined;
  if (named.length > 1 || build.classes?.length) return rebuildMulticlass(build, newSheet, row);
  const level = row.level;
  const start = logStart(build);
  const top = start + build.hitPoints.length;
  const upTo = <T extends { level: number }>(list: readonly T[] | undefined) =>
    (list ?? []).filter((x) => x.level <= level);
  const subclass =
    build.subclass && normalizeKey(row.subclass) === normalizeKey(build.subclass.name)
      ? build.subclass
      : undefined;
  const { subclass: _old, ...rest } = build;
  const base: CharacterBuild = {
    ...rest,
    improvements: upTo(build.improvements),
    ...(build.picks ? { picks: upTo(build.picks) } : {}),
    ...(subclass ? { subclass } : {}),
  };
  if (level >= start && level <= top) {
    return { ...base, hitPoints: build.hitPoints.slice(0, level - start) };
  }
  // Levels gained somewhere else, or a sheet below where the log starts: it starts again here.
  return {
    ...base,
    asImported: { level, maxHp: clamp(newSheet.maxHp, 1, 999) },
    hitPoints: [],
  };
}

/**
 * A multiclass log kept in step with a new sheet (ADR 0085 item 6): the starting class and the
 * classes still on the sheet, with their subclasses while the sheet names them, and the picks
 * up to the new character level. It starts again at the new sheet, so the starting class is
 * never asked twice.
 */
function rebuildMulticlass(
  build: CharacterBuild,
  newSheet: Pick<Sheet, 'classes' | 'maxHp'>,
  row: Sheet['classes'][number],
): CharacterBuild {
  const level = characterLevel(newSheet);
  const same = (sub: SheetRef | undefined, name: string | undefined) =>
    sub && normalizeKey(name ?? '') === normalizeKey(sub.name) ? sub : undefined;
  const classes = (build.classes ?? []).flatMap((c) => {
    const r = newSheet.classes.find((x) => sameClass(x, c.class));
    if (!r) return [];
    const subclass = same(c.subclass, r.subclass);
    return [{ class: c.class, ...(subclass ? { subclass } : {}) }];
  });
  const subclass = same(build.subclass, row.subclass);
  const upTo = <T extends { level: number }>(list: readonly T[] | undefined) =>
    (list ?? []).filter((x) => x.level <= level);
  const { subclass: _s, classes: _c, levelClasses: _l, ...rest } = build;
  return {
    ...rest,
    ...(subclass ? { subclass } : {}),
    ...(classes.length ? { classes } : {}),
    improvements: upTo(build.improvements),
    ...(build.picks ? { picks: upTo(build.picks) } : {}),
    asImported: { level, maxHp: clamp(newSheet.maxHp, 1, 999) },
    hitPoints: [],
  };
}

/** What Level up needs to know which classes a sheet has after the level. */
type ClassesChoices = Pick<
  LevelUpChoices,
  'sheet' | 'cls' | 'classRef' | 'definitions' | 'subclass'
> & {
  build: Pick<CharacterBuild, 'edition' | 'class'>;
};

/**
 * The sheet's class rows after the level: the levelled row one level up with its subclass, or
 * the new class added at 1st level, with the index of the row levelled and its class's level.
 */
function classesAfterLevel(c: ClassesChoices): {
  classes: Sheet['classes'];
  levelled: number;
  level: number;
  ref: SheetRef;
} {
  const ref = c.classRef ?? c.build.class;
  const found = c.sheet.classes.findIndex((r) => sameClass(r, ref));
  // A builder's log names its one class; a sheet whose row was renamed still levels that row.
  const rowIndex = found < 0 && !c.classRef ? 0 : found;
  const row = c.sheet.classes[rowIndex];
  /** The class's level after this one. */
  const level = Math.min(20, (row?.level ?? 0) + 1);
  const subclassName = c.subclass
    ? { subclass: c.subclass.option.name, subclassRef: c.subclass.ref }
    : {};
  const classes: Sheet['classes'] = row
    ? c.sheet.classes.map((r, i) => (i === rowIndex ? { ...r, level, ...subclassName } : r))
    : [...c.sheet.classes, { name: c.cls.name, ref, subclass: '', level: 1, ...subclassName }];
  return { classes, levelled: row ? rowIndex : classes.length - 1, level, ref };
}

/**
 * The classes the multiclass slots are read from after the level, each with its subclass's own
 * table when it has one: null for a character with one class, `unknown` when a class has no
 * definition.
 */
function multiclassAfter(
  c: ClassesChoices,
  classes: Sheet['classes'],
  levelled: number,
): ClassAtLevel[] | 'unknown' | null {
  const named = classes.flatMap((r, i) => (normalizeKey(r.name) ? [{ r, i }] : []));
  if (named.length <= 1) return null;
  const subclasses = c.definitions?.subclasses ?? [];
  const known = named.flatMap(({ r, i }): ClassAtLevel[] => {
    const cls = i === levelled ? c.cls : findClass(r, { classes: c.definitions?.classes ?? [] });
    if (!cls) return [];
    const sub =
      (i === levelled ? c.subclass?.option : undefined) ??
      findSubclass(cls, r.subclass.trim(), { subclasses });
    const table = sub?.slots ? (l: number) => sub.slots!(l) : undefined;
    return [{ cls, level: r.level, ...(table ? { subclassSlots: table } : {}) }];
  });
  return known.length < named.length ? 'unknown' : known;
}

/**
 * The classes that make Level up leave a sheet's spell slots as they are: on a sheet with
 * several classes after the level, all with definitions, those that cast outside the multiclass
 * rules (`castsOutsideMulticlassRules`). Empty where Level up works the slots out, or leaves them
 * for another reason. The Level up panel says so before the level is applied.
 */
export function levelUpSlotsByHand(c: ClassesChoices): OutsideCaster[] {
  const { classes, levelled } = classesAfterLevel(c);
  const known = multiclassAfter(c, classes, levelled);
  return known && known !== 'unknown' ? castsOutsideMulticlassRules(known, c.build.edition) : [];
}

/**
 * The spell slots after the level, read the way the rules check reads them. One class: its own
 * table by edition (a 2014 build follows the 2014 slots: half casters from 2nd level, the
 * warlock's table), or its subclass's when the class has none (a casting subclass from a
 * book). Several classes: the multiclass rules (ADR 0085 item 6), when every one of them has a
 * definition and none casts outside those rules. Where the rules give no slots, or cannot say,
 * the sheet's own stand: slots typed by hand or read from a PDF are not Level up's to take away.
 *
 * With the slots goes what a short rest gives back (`slotsOnShortRest`, `pactSlots`), wherever
 * the rules gave the slots: every slot when they are all Pact Magic's, the Pact Magic slots
 * alone beside another class's, and on a sheet with no Pact Magic class no `pactSlots`, with
 * `slotsOnShortRest` left as the player set it. Where the sheet's own slots stand, so do both.
 */
function slotsAfter(
  c: LevelUpChoices,
  classes: Sheet['classes'],
  levelled: number,
  level: number,
): Pick<Sheet, 'slots' | 'slotsOnShortRest' | 'pactSlots'> {
  const any = (slots: readonly number[]) => slots.some((n) => n > 0);
  const { slots: had, slotsOnShortRest, pactSlots } = c.sheet;
  const asItIs = {
    slots: had,
    ...(slotsOnShortRest !== undefined ? { slotsOnShortRest } : {}),
    ...(pactSlots ? { pactSlots } : {}),
  };
  const noPact = (slots: number[]) => ({
    slots,
    ...(slotsOnShortRest !== undefined ? { slotsOnShortRest } : {}),
  });
  const known = multiclassAfter(c, classes, levelled);
  if (known === 'unknown') return asItIs;
  if (known) {
    // A class that casts outside the multiclass rules: the sheet's slots stand, with what a
    // short rest gives back, even beside a Pact Magic class (`levelUpSlotsByHand` says so).
    if (castsOutsideMulticlassRules(known, c.build.edition).length) return asItIs;
    const parts = multiclassSlotParts(known, c.build.edition);
    if (!any(parts.slots)) return asItIs;
    if (!known.some((k) => k.cls.casterType === 'PACT')) return noPact(parts.slots);
    if (!parts.other) return { slots: parts.slots, slotsOnShortRest: true };
    // Beside another class's slots, only the Pact Magic ones come back; when they cannot be
    // told apart (a book's table with slots of several levels), none do.
    return {
      slots: parts.slots,
      ...(parts.pact ? { pactSlots: withPactUsed(pactSlots, parts.pact) } : {}),
    };
  }
  const own = classSlots(c.cls, level, c.build.edition);
  if (any(own))
    return c.cls.casterType === 'PACT' ? { slots: own, slotsOnShortRest: true } : noPact(own);
  const fromSubclass = c.subclass?.option.slots?.(level) ?? [];
  return any(fromSubclass) ? noPact(fromSubclass) : asItIs;
}

/** The class's casting ability as a sheet field, or nothing for a class that casts none. */
function castingAbilityFor(
  cls: ClassOption,
  edition: CharacterBuild['edition'],
): Pick<Sheet, 'spellcastingAbility'> | Record<string, never> {
  const ability = castingAbilityOf(cls, edition === '2014' ? '2014' : '2024');
  return ability ? { spellcastingAbility: ability } : {};
}

/**
 * Whether Level up adds a level's feature to the sheet. One whose name the sheet does not list
 * is new. One it does list is not added twice (a sheet typed by hand or read from a PDF may
 * list it already), unless the class means it to be there again: the SRD gives some names once
 * more at a later level with other text (a second use, a larger die). `earlier` is what the same
 * class or subclass gives below this level. The feature gets its own row when the sheet has no
 * more rows of that name than the class had given before, and none with this text.
 */
export function featureIsNew(
  listed: readonly { name: string; text: string }[],
  feature: { name: string; text: string },
  earlier: readonly { name: string; text: string }[],
): boolean {
  const key = normalizeKey(feature.name);
  if (!key) return false;
  const squash = (t: string) => t.replace(/\s+/g, ' ').trim();
  const text = squash(feature.text);
  const same = listed.filter((f) => normalizeKey(f.name) === key);
  if (same.length === 0) return true;
  if (same.some((f) => squash(f.text) === text)) return false;
  const before = new Set(
    earlier
      .filter((f) => normalizeKey(f.name) === key)
      .map((f) => squash(f.text))
      .filter((t) => t !== text),
  );
  return before.size > 0 && same.length <= before.size;
}

/** Features a character never has twice (the SRDs' multiclassing rules): Extra Attack, and those that give another way to work out Armor Class. */
const ONCE_ONLY = new Set(
  ['Extra Attack', 'Unarmored Defense', 'Draconic Resilience'].map(normalizeKey),
);

/**
 * Whose a sheet row is, by its `from` ("Cleric 2", "Life Domain 3"): the class being levelled
 * (or its subclass), another of the character's classes, or neither (typed by hand, read from a
 * PDF), for Level up's features and limited uses with several classes (rules-character#3).
 */
export interface RowOwner {
  mine(from: string | undefined): boolean;
  others(from: string | undefined): boolean;
  /**
   * 2014 rules with several classes: a feature two classes give is one row whose uses are the
   * larger count (SRD 5.1, Channel Divinity). Under 2024 each class's is its own row.
   */
  shared: boolean;
}

export function rowOwner(
  classes: readonly { name: string; subclass?: string }[],
  levelled: { name: string; subclass?: string },
  edition: '2014' | '2024',
): RowOwner {
  const names = (c: { name: string; subclass?: string }) =>
    [c.name, c.subclass ?? ''].map((n) => n.trim()).filter(Boolean);
  const own = names(levelled);
  const ownKeys = new Set(own.map(normalizeKey));
  const other = classes
    .filter((c) => !ownKeys.has(normalizeKey(c.name)))
    .flatMap(names)
    .filter((n) => !ownKeys.has(normalizeKey(n)));
  const gives = (list: readonly string[], from: string | undefined) => {
    const f = (from ?? '').trim();
    return list.some((n) =>
      new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+\\d+$`, 'i').test(f),
    );
  };
  return {
    mine: (from) => gives(own, from),
    others: (from) => gives(other, from),
    shared: edition === '2014' && other.length > 0,
  };
}

/**
 * The sheet's rows as the class being levelled sees them: under 2024 a row another class gave is
 * that class's, so this class adds its own row of the name (Channel Divinity, Spellcasting);
 * under 2014 so is each one but a feature with limited uses, which the classes share. Extra
 * Attack and the Armor Class features are never added twice.
 */
export function rowsForClass<T extends { name: string; from?: string }>(
  listed: readonly T[],
  owner: RowOwner,
  usesNames: readonly string[] = [],
): T[] {
  const shared = new Set(usesNames.map(normalizeKey));
  return listed.filter((row) => {
    if (!owner.others(row.from)) return true;
    const key = normalizeKey(row.name);
    return ONCE_ONLY.has(key) || (owner.shared && shared.has(key));
  });
}

/** What a class or subclass gives below a level, for `featureIsNew`. */
export function featuresBelow(
  features: (level: number) => readonly { name: string; text: string }[],
  level: number,
): { name: string; text: string }[] {
  return Array.from({ length: Math.max(0, level - 1) }, (_, i) => features(i + 1)).flat();
}

/**
 * One held option of a feature is replaced at each level (BUILDER.md: a Fighting Style, a
 * Warlock's invocation, a Sorcerer's Metamagic option): the first swap of each feature is kept.
 */
export function oneSwapPerFeature(swaps: readonly SwapPick[]): SwapPick[] {
  const seen = new Set<string>();
  return swaps.filter((s) => {
    const key = `${normalizeKey(s.feature)}|${JSON.stringify(s.of ?? null)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function levelUpSheet(c: LevelUpChoices): { sheet: Sheet; build: CharacterBuild } {
  const { classes, levelled, level, ref } = classesAfterLevel(c);
  /** The character's level after this one. */
  const total = Math.min(20, characterLevel(c.sheet) + (c.sheet.classes.length ? 1 : 0));
  const starting = sameRef(ref, c.build.class);
  const imp = c.improvement;
  const abilities = improvedAbilities(c.sheet.abilities, imp);

  const features = [...c.sheet.features];
  const edition = c.build.edition === '2014' ? '2014' : '2024';
  const owner = rowOwner(
    c.sheet.classes,
    { name: c.cls.name, subclass: c.subclass?.option.name },
    edition,
  );
  const usesNames = [
    ...(c.cls.uses?.(level, abilities) ?? []),
    ...(c.subclass?.option.uses?.(level, abilities) ?? []),
  ].map((u) => u.name);
  const fresh = (
    f: { name: string; text: string },
    from: (level: number) => readonly { name: string; text: string }[],
  ) => featureIsNew(rowsForClass(features, owner, usesNames), f, featuresBelow(from, level));
  for (const f of c.cls.features(level)) {
    if (isChoiceFeature(f.name) || !fresh(f, c.cls.features)) continue;
    features.push(featureRow(f.name, `${c.cls.name} ${level}`, f.text, c.newId));
  }
  if (c.subclass) {
    for (const f of c.subclass.option.features(level)) {
      if (!fresh(f, c.subclass.option.features)) continue;
      features.push(featureRow(f.name, `${c.subclass.option.name} ${level}`, f.text, c.newId));
    }
  }
  if (imp?.kind === 'feat') {
    features.push({
      ...featureRow(imp.feat.name, `${c.cls.name} ${level}`, imp.text, c.newId),
      ref: imp.feat,
    });
  }
  const gained = c.multiclass
    ? withMulticlassGain(c.sheet, c.multiclass.gain, c.multiclass)
    : { otherProficiencies: c.sheet.otherProficiencies, skills: c.sheet.skills };
  const picked = {
    features,
    skills: { ...gained.skills },
    otherProficiencies: gained.otherProficiencies,
  };
  applyPicks(picked, c.picks ?? [], `${c.cls.name} ${level}`, () => newRowId('feature', c.newId));
  const { skills } = picked;
  // Picks replaced at this level, in the features now and in the log below.
  let swappedPicks = c.build.picks;
  for (const s of oneSwapPerFeature(c.swaps ?? [])) {
    const out = applySwap(features, swappedPicks, s);
    features.splice(0, features.length, ...out.features);
    swappedPicks = out.picks;
  }
  // Limited uses at the new level, from a book that writes them (ADR 0085).
  applyUses(features, c.cls.uses?.(level, abilities) ?? [], owner);
  if (c.subclass) applyUses(features, c.subclass.option.uses?.(level, abilities) ?? [], owner);

  const { slotsOnShortRest: _rest, pactSlots: _pact, ...before } = c.sheet;
  // Several casting classes: each keeps the ability it casts with, and the level's new spells
  // name their class (ADR 0085 item 6).
  const casting = withClassAbilities(classes, (r, i) => {
    const cls = i === levelled ? c.cls : findClass(r, { classes: c.definitions?.classes ?? [] });
    return cls ? (castingAbilityOf(cls, edition) ?? null) : null;
  });
  const spellClass =
    casting.filter((r) => r.spellcastingAbility).length > 1 ? { class: c.cls.name } : {};
  const sheet: Sheet = {
    ...before,
    classes: casting,
    abilities,
    skills,
    otherProficiencies: picked.otherProficiencies,
    // Max HP worked out (ADR 0085 §3), by `withWorkedOutMaxHp` below, from the log: a sheet
    // without one starts it at its max HP so far.
    hpLog: (() => {
      const log = c.sheet.hpLog ?? hpLogFromSheet(c.sheet);
      const roll = c.roll ?? c.hitPoints - scoreModifier(c.sheet.abilities.con);
      return { ...log, rolls: [...log.rolls, clamp(roll, 1, 20)] };
    })(),
    features,
    // A first class that casts brings the ability it casts with; one already set stays.
    ...(c.sheet.spellcastingAbility ? {} : castingAbilityFor(c.cls, c.build.edition)),
    ...slotsAfter(c, classes, levelled, level),
    spells: [
      ...c.sheet.spells,
      ...(c.spells ?? []).map((s) => ({ ...spellRow(s, s.level > 0, c.newId), ...spellClass })),
    ],
  };
  // The classes after the starting one, with this one added the first time (ADR 0085 item 6).
  const others = c.build.classes ?? [];
  const known = starting || others.some((o) => sameRef(o.class, ref));
  const classesAfter = starting
    ? others
    : (known ? others : [...others, { class: ref }]).map((o) =>
        sameRef(o.class, ref) && c.subclass ? { ...o, subclass: c.subclass.ref } : o,
      );
  const build: CharacterBuild = {
    ...c.build,
    ...(c.subclass && starting ? { subclass: c.subclass.ref } : {}),
    ...(classesAfter.length
      ? {
          classes: classesAfter,
          levelClasses: [
            ...(c.build.levelClasses ?? c.build.hitPoints.map(() => c.build.class.key)),
            ref.key,
          ],
        }
      : {}),
    hitPoints: [...c.build.hitPoints, Math.max(1, c.hitPoints)],
    // Picks and improvements are kept at the character level they were taken at.
    ...(c.picks?.length || swappedPicks
      ? {
          picks: [
            ...(swappedPicks ?? []),
            ...(c.picks ?? []).map((p) => ({
              level: total,
              feature: p.feature,
              option: p.option.name,
            })),
          ],
        }
      : {}),
    improvements: [
      ...(c.build.improvements ?? []),
      ...(imp
        ? [
            {
              level: total,
              detail:
                imp.kind === 'feat'
                  ? `${imp.feat.name}${imp.ability ? ` (+1 ${imp.ability})` : ''}`
                  : imp.kind === 'plus2'
                    ? `+2 ${imp.ability}`
                    : `+1 ${imp.abilities[0]}, +1 ${imp.abilities[1]}`,
            },
          ]
        : []),
    ],
  };
  return { sheet: withWorkedOutMaxHp(sheet), build };
}
