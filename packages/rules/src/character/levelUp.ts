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
import { scoreModifier } from './derive';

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
  uses?(level: number): LimitedUse[];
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
  cls: ClassOption;
  /** The subclass, picked at the class's subclass level (and kept after). */
  subclass?: { option: SubclassOption; ref: SheetRef };
  /** Hit points this level gives (fixed or rolled, Constitution included). */
  hitPoints: number;
  improvement?: Improvement;
  /** Cantrips and prepared spells added this level. */
  spells?: ReadonlyArray<{ ref: SheetRef; level: number }>;
  /** The option picked for each of the level's choice features (ADR 0085). */
  picks?: ReadonlyArray<{ feature: string; option: { name: string; text: string } }>;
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
 * changes; features already on it are not added again.
 */
export function logFromSheet(
  sheet: Pick<Sheet, 'classes' | 'maxHp'>,
  edition: CharacterEdition,
  cls: SheetRef,
  subclass?: SheetRef,
): CharacterBuild {
  return {
    edition,
    class: cls,
    size: 'Medium',
    asImported: {
      level: Math.min(20, Math.max(1, builtLevel(sheet))),
      maxHp: Math.min(999, Math.max(1, sheet.maxHp)),
    },
    classSkills: [],
    hitPoints: [],
    improvements: [],
    ...(subclass ? { subclass } : {}),
  };
}

/**
 * The log Level up follows: the character's, while the sheet's one class is still the log's.
 * A sheet whose class was changed by hand no longer fits it, and Level up builds a new one.
 */
export function currentLog(
  sheet: Pick<Sheet, 'classes'>,
  build: CharacterBuild | undefined,
): CharacterBuild | undefined {
  const named = sheet.classes.filter((c) => normalizeKey(c.name));
  return build && named.length === 1 && sameClass(named[0], build.class) ? build : undefined;
}

/**
 * Why Level up cannot add a level to a character (ADR 0085 §4), or null when it can: the sheet
 * names no class, or several (multiclassing comes later), or a class none of its books define.
 */
export function levelUpBlocked(
  sheet: Pick<Sheet, 'classes'>,
  build: CharacterBuild | undefined,
  classes: readonly ClassOption[],
): string | null {
  const named = sheet.classes.filter((c) => normalizeKey(c.name));
  if (named.length === 0) return 'Give the character a class first.';
  if (named.length > 1) {
    return 'Level up adds a level to a character with one class. Add the level by hand.';
  }
  const log = currentLog(sheet, build);
  const row = log ? { name: log.class.name, ref: log.class } : named[0]!;
  if (findClass(row, { classes })) return null;
  return `Level up needs the ${row.name.trim()} class, which isn't in this character's books. Add the level by hand.`;
}

/** The level a log starts at: where it was built from a sheet, or 1 for the builder's. */
const logStart = (build: CharacterBuild) => build.asImported?.level ?? 1;

const sameClass = (row: Sheet['classes'][number] | undefined, ref: SheetRef) =>
  !!row &&
  (row.ref?.key === ref.key || normalizeKey(row.name) === normalizeKey(ref.name)) &&
  !!normalizeKey(row.name);

/**
 * The levels Level up added that a new sheet does not have (ADR 0085 §4, Update from PDF): the
 * class's name and the levels, Fighter 4 and 5. None for a character with no log, since
 * nothing was added here.
 */
export function levelsReplaced(
  oldSheet: Pick<Sheet, 'classes'>,
  build: CharacterBuild | undefined,
  newSheet: Pick<Sheet, 'classes'>,
): { name: string; levels: number[] } {
  const name = oldSheet.classes[0]?.name.trim() || build?.class.name || '';
  if (!build) return { name, levels: [] };
  const top = builtLevel(oldSheet);
  const next = newSheet.classes[0];
  const kept = sameClass(next, build.class) ? next!.level : 0;
  const levels: number[] = [];
  for (let l = Math.max(kept + 1, logStart(build) + 1); l <= top; l += 1) levels.push(l);
  return { name, levels };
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
  const row = named[0];
  if (named.length !== 1 || !sameClass(row, build.class)) return undefined;
  const level = row!.level;
  const start = logStart(build);
  const top = start + build.hitPoints.length;
  const upTo = <T extends { level: number }>(list: readonly T[] | undefined) =>
    (list ?? []).filter((x) => x.level <= level);
  const subclass =
    build.subclass && normalizeKey(row!.subclass) === normalizeKey(build.subclass.name)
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

/** Sets a feature's limited uses to a level's, keeping those spent (at most the new maximum). */
function applyUses(features: Sheet['features'], uses: readonly LimitedUse[]): void {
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

export function levelUpSheet(c: LevelUpChoices): { sheet: Sheet; build: CharacterBuild } {
  const level = Math.min(20, builtLevel(c.sheet) + 1);
  const imp = c.improvement;
  const abilities = improvedAbilities(c.sheet.abilities, imp);

  const features = [...c.sheet.features];
  // A sheet built from a PDF or by hand may list a feature already: it is not added twice.
  const has = new Set(features.map((f) => normalizeKey(f.name)));
  const fresh = (name: string) => {
    const key = normalizeKey(name);
    if (!key || has.has(key)) return false;
    has.add(key);
    return true;
  };
  for (const f of c.cls.features(level)) {
    if (CHOICE_FEATURE.test(f.name) || !fresh(f.name)) continue;
    features.push({
      id: id('feature'),
      name: f.name,
      from: `${c.cls.name} ${level}`,
      text: f.text,
    });
  }
  if (c.subclass) {
    for (const f of c.subclass.option.features(level)) {
      if (!fresh(f.name)) continue;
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
  for (const p of c.picks ?? []) {
    const name = `${p.feature}: ${p.option.name}`;
    if (!fresh(name)) continue;
    features.push({ id: id('feature'), name, from: `${c.cls.name} ${level}`, text: p.option.text });
  }
  // Limited uses at the new level, from a book that writes them (ADR 0085).
  applyUses(features, c.cls.uses?.(level) ?? []);
  if (c.subclass) applyUses(features, c.subclass.option.uses?.(level) ?? []);

  const first = c.sheet.classes[0];
  const classes: Sheet['classes'] = first
    ? [
        {
          ...first,
          level,
          ...(c.subclass ? { subclass: c.subclass.option.name, subclassRef: c.subclass.ref } : {}),
        },
        ...c.sheet.classes.slice(1),
      ]
    : c.sheet.classes;

  const sheet: Sheet = {
    ...c.sheet,
    classes,
    abilities,
    maxHp: Math.min(
      999,
      c.sheet.maxHp +
        Math.max(1, c.hitPoints) +
        constitutionHitPoints(c.sheet.abilities, abilities, level),
    ),
    features,
    // A 2014 build follows the 2014 slots (half casters from 2nd level, the warlock's table).
    slots:
      c.build.edition === '2014'
        ? spellSlots2014(c.cls, level, spellSlots(c.cls, level))
        : spellSlots(c.cls, level),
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
  const build: CharacterBuild = {
    ...c.build,
    ...(c.subclass ? { subclass: c.subclass.ref } : {}),
    hitPoints: [...c.build.hitPoints, Math.max(1, c.hitPoints)],
    ...(c.picks?.length || c.build.picks
      ? {
          picks: [
            ...(c.build.picks ?? []),
            ...(c.picks ?? []).map((p) => ({ level, feature: p.feature, option: p.option.name })),
          ],
        }
      : {}),
    improvements: [
      ...(c.build.improvements ?? []),
      ...(imp
        ? [
            {
              level,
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
  return { sheet, build };
}
