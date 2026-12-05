import type {
  Ability,
  CharacterBuild,
  CharacterEdition,
  ClassRecord,
  Sheet,
  SheetRef,
} from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { spellSlots, type ClassOption, type LimitedUse } from './build2024';
import { spellSlots2014 } from './build2014';
import { findClass } from './check';
import { characterLevel, hpLogFromSheet, scoreModifier, withWorkedOutMaxHp } from './derive';
import { multiclassSlots } from './multiclass';
import { applyPicks, type ChoicePick } from './srdChoices';
import { applyUses } from './srdUses';

/**
 * Level up for a character the guided builder made (docs/BUILDER.md): one level in its class,
 * with the hit points gained, the new features, the subclass at its level, an ability score
 * improvement or a feat at ASI levels, and the spells picked; spell slots follow the class.
 * Pure: the screens gather the choices, this writes the sheet and the build record.
 */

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
  /** Its own limited uses at a level, from a book's counters (ADR 0085). */
  uses?(level: number, abilities?: Sheet['abilities']): LimitedUse[];
}

/** A subclass record (a class record with `subclassOf`) as Level up reads it. */
export function readSubclass(record: ClassRecord): SubclassOption | null {
  const of = record.data.extra['subclassOf']?.[0];
  if (!of) return null;
  return {
    key: record.key,
    name: record.displayName,
    of,
    features: (level) =>
      (record.data.levels.find((l) => l.level === level)?.features ?? []).map((f) => ({
        name: f.name,
        text: f.text,
      })),
    ...(record.sourceBook ? { book: record.sourceBook } : {}),
    sourceId: record.sourceId,
  };
}

/**
 * An ability score improvement: +2 to one, or +1 to two; or a feat instead, with the ability
 * its own increase raises when it has one (ADR 0085).
 */
export type Improvement =
  | { kind: 'plus2'; ability: Ability }
  | { kind: 'plus1'; abilities: [Ability, Ability] }
  | { kind: 'feat'; feat: SheetRef; text: string; ability?: Ability; max?: number };

const ABILITY_WORDS: ReadonlyArray<[string, Ability]> = [
  ['strength', 'str'],
  ['dexterity', 'dex'],
  ['constitution', 'con'],
  ['intelligence', 'int'],
  ['wisdom', 'wis'],
  ['charisma', 'cha'],
];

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
  const abilities = which.startsWith('one ability')
    ? ABILITY_WORDS.map(([, a]) => a)
    : ABILITY_WORDS.filter(([w]) => which.includes(w)).map(([, a]) => a);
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
   * The definitions of the character's other classes, for the spell slots of several classes;
   * one with a single class needs none.
   */
  definitions?: { classes: readonly ClassOption[] };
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
}

/** Features a level lists that are not features to keep on a sheet: the choices made here. */
const CHOICE_FEATURE = /^(ability score improvement|.* subclass(es)?)$/i;

let nextId = 0;
const id = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(nextId += 1)}`;

/** The class level a sheet made by the builder is at. */
export function builtLevel(sheet: Pick<Sheet, 'classes'>): number {
  return sheet.classes[0]?.level ?? 1;
}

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
      level: Math.min(20, Math.max(1, characterLevel(sheet))),
      maxHp: Math.min(999, Math.max(1, sheet.maxHp)),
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

const sameClass = (row: Sheet['classes'][number] | undefined, ref: SheetRef) =>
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
    asImported: { level, maxHp: Math.min(999, Math.max(1, newSheet.maxHp)) },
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
  const level = Math.min(20, Math.max(1, characterLevel(newSheet)));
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
    asImported: { level, maxHp: Math.min(999, Math.max(1, newSheet.maxHp)) },
    hitPoints: [],
  };
}

/**
 * The spell slots after the level, read the way the rules check reads them. One class: its own
 * table by edition (a 2014 build follows the 2014 slots: half casters from 2nd level, the
 * warlock's table), or its subclass's when the class has none (a casting subclass from a
 * book). Several classes: the multiclass rules (ADR 0085 item 6), when every one of them has a
 * definition. Where the rules give no slots, or cannot say, the sheet's own stand: slots typed
 * by hand or read from a PDF are not Level up's to take away.
 */
function slotsAfter(
  c: LevelUpChoices,
  classes: Sheet['classes'],
  levelled: number,
  level: number,
): number[] {
  const any = (slots: readonly number[]) => slots.some((n) => n > 0);
  const named = classes.flatMap((r, i) => (normalizeKey(r.name) ? [{ r, i }] : []));
  if (named.length > 1) {
    const known = named.flatMap(({ r, i }) => {
      const cls = i === levelled ? c.cls : findClass(r, { classes: c.definitions?.classes ?? [] });
      return cls ? [{ cls, level: r.level }] : [];
    });
    if (known.length < named.length) return c.sheet.slots;
    const slots = multiclassSlots(known, c.build.edition);
    return any(slots) ? slots : c.sheet.slots;
  }
  const own =
    c.build.edition === '2014'
      ? spellSlots2014(c.cls, level, spellSlots(c.cls, level))
      : spellSlots(c.cls, level);
  if (any(own)) return own;
  const fromSubclass = c.subclass?.option.slots?.(level) ?? [];
  return any(fromSubclass) ? fromSubclass : c.sheet.slots;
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

/** What a class or subclass gives below a level, for `featureIsNew`. */
export function featuresBelow(
  features: (level: number) => readonly { name: string; text: string }[],
  level: number,
): { name: string; text: string }[] {
  return Array.from({ length: Math.max(0, level - 1) }, (_, i) => features(i + 1)).flat();
}

export function levelUpSheet(c: LevelUpChoices): { sheet: Sheet; build: CharacterBuild } {
  const ref = c.classRef ?? c.build.class;
  const found = c.sheet.classes.findIndex((r) => sameClass(r, ref));
  // A builder's log names its one class; a sheet whose row was renamed still levels that row.
  const rowIndex = found < 0 && !c.classRef ? 0 : found;
  const row = c.sheet.classes[rowIndex];
  /** The class's level after this one, and the character's. */
  const level = Math.min(20, (row?.level ?? 0) + 1);
  const total = Math.min(20, characterLevel(c.sheet) + (c.sheet.classes.length ? 1 : 0));
  const starting = sameRef(ref, c.build.class);
  const imp = c.improvement;
  const abilities = improvedAbilities(c.sheet.abilities, imp);

  const features = [...c.sheet.features];
  const fresh = (
    f: { name: string; text: string },
    from: (level: number) => readonly { name: string; text: string }[],
  ) => featureIsNew(features, f, featuresBelow(from, level));
  for (const f of c.cls.features(level)) {
    if (CHOICE_FEATURE.test(f.name) || !fresh(f, c.cls.features)) continue;
    features.push({
      id: id('feature'),
      name: f.name,
      from: `${c.cls.name} ${level}`,
      text: f.text,
    });
  }
  if (c.subclass) {
    for (const f of c.subclass.option.features(level)) {
      if (!fresh(f, c.subclass.option.features)) continue;
      features.push({
        id: id('feature'),
        name: f.name,
        from: `${c.subclass.option.name} ${level}`,
        text: f.text,
      });
    }
  }
  if (imp?.kind === 'feat') {
    features.push({
      id: id('feature'),
      name: imp.feat.name,
      from: `${c.cls.name} ${level}`,
      text: imp.text,
      ref: imp.feat,
    });
  }
  const skills = { ...c.sheet.skills };
  applyPicks({ features, skills }, c.picks ?? [], `${c.cls.name} ${level}`, () => id('feature'));
  // Limited uses at the new level, from a book that writes them (ADR 0085).
  applyUses(features, c.cls.uses?.(level, abilities) ?? []);
  if (c.subclass) applyUses(features, c.subclass.option.uses?.(level, abilities) ?? []);

  const subclassName = c.subclass
    ? { subclass: c.subclass.option.name, subclassRef: c.subclass.ref }
    : {};
  const classes: Sheet['classes'] = row
    ? c.sheet.classes.map((r, i) => (i === rowIndex ? { ...r, level, ...subclassName } : r))
    : [...c.sheet.classes, { name: c.cls.name, ref, subclass: '', level: 1, ...subclassName }];

  const sheet: Sheet = {
    ...c.sheet,
    classes,
    abilities,
    skills,
    maxHp: Math.min(
      999,
      c.sheet.maxHp +
        Math.max(1, c.hitPoints) +
        constitutionHitPoints(c.sheet.abilities, abilities, total),
    ),
    // Max HP worked out (ADR 0085 §3): a sheet without a log starts one at its max HP so far.
    hpLog: (() => {
      const log = c.sheet.hpLog ?? hpLogFromSheet(c.sheet);
      const roll = c.roll ?? c.hitPoints - scoreModifier(c.sheet.abilities.con);
      return { ...log, rolls: [...log.rolls, Math.min(20, Math.max(1, roll))] };
    })(),
    features,
    slots: slotsAfter(c, classes, row ? rowIndex : classes.length - 1, level),
    spells: [
      ...c.sheet.spells,
      ...(c.spells ?? []).map((s) => ({
        id: id('spell'),
        name: s.ref.name,
        level: s.level,
        prepared: s.level > 0,
        ref: s.ref,
      })),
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
    ...(c.picks?.length || c.build.picks
      ? {
          picks: [
            ...(c.build.picks ?? []),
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
