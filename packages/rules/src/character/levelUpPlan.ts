import type {
  Ability,
  CharacterBuild,
  CharacterEdition,
  FeatRecord,
  Sheet,
  SheetRef,
  SpellRecord,
} from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';
import { spellCounts2014 } from './build2014';
import { featCategory, fixedHitPointsPerLevel, spellCounts, spellOnClassList } from './build2024';
import {
  castingAbilityOf,
  findClass,
  findSubclass,
  maxSpellLevel,
  type ClassOption,
  type SubclassOption,
} from './definitions';
import { characterLevel, featureHitPoints, scoreModifier } from './derive';
import {
  isChoiceFeature,
  constitutionHitPoints,
  featIncrease,
  featureIsNew,
  featuresBelow,
  improvedAbilities,
  type Improvement,
} from './levelUp';
import { multiclassUnmet } from './multiclass';

/**
 * What Level up decides before anything is written (docs/BUILDER.md, ADR 0085): which class the
 * character started in and which one the level is in, the subclass it has, the feats it may
 * take, the hit points the level gives, the spells it may add and the features that are new.
 * Pure: the panel keeps what was picked and shows what these return; `levelUpSheet` writes it.
 */

/** A class or subclass as it is offered: its definition, and the ref a sheet names it by. */
export interface OfferedOption<T> {
  option: T;
  ref: SheetRef;
}

type ClassRow = Sheet['classes'][number];

export interface LevelUpClasses<C extends OfferedOption<ClassOption>> {
  /** The sheet's class rows that name a class. */
  named: ClassRow[];
  /** The offered class a row or a ref names, when the character's books define it. */
  offeredFor(r: Pick<ClassRow, 'name' | 'ref'>): C | undefined;
  /** A row's class by ref: the offered one's, the row's own, or one made from its name. */
  rowRef(r: ClassRow): SheetRef;
  /**
   * The class the character started in (ADR 0085 item 6): the log's; the answer given for a
   * sheet with several classes and no log, undefined until it is given; the only class otherwise.
   */
  startRow: ClassRow | undefined;
  /** `row:<index>` for one of the sheet's classes, `new:<key>` for a new one, or none. */
  target: string;
  /** The sheet's row the level is in; undefined for a new class. */
  row: ClassRow | undefined;
  /** The class the level is in, when the character's books define it. */
  cls: C | undefined;
  /** Whether the level is in the class the character started in. */
  isStart: boolean;
  /** The class's level after this one, and the character's. */
  level: number;
  total: number;
  /** The classes it may take a first level in, with what it lacks for each. */
  newClasses: Array<{ c: C; unmet: string[] }>;
}

/** The class a level is in, among the sheet's classes and the ones offered. */
export function levelUpClasses<C extends OfferedOption<ClassOption>>(c: {
  sheet: Pick<Sheet, 'classes' | 'abilities'>;
  /** The character's log, while it still fits the sheet (`currentLog`). */
  build: CharacterBuild | undefined;
  classes: readonly C[];
  /** The SRD 5.1's prerequisites table; the 2024 classes name their primary ability. */
  prerequisites?: ReadonlyMap<string, string> | undefined;
  /** Which named row the player said the character started in, for a sheet with no log. */
  startAnswer: number | null;
  /** The class picked for this level (`row:<index>` or `new:<key>`); empty, the starting one. */
  into: string;
}): LevelUpClasses<C> {
  const { sheet, build } = c;
  const definitions = c.classes.map((x) => x.option);
  const offeredFor = (r: Pick<ClassRow, 'name' | 'ref'>) => {
    const found = findClass(r, { classes: definitions });
    return c.classes.find((x) => x.option === found);
  };
  const named = sheet.classes.filter((r) => normalizeKey(r.name));
  // The log's class as the books offer it: a row for the same offered class is the start. A
  // class the books do not offer is found by its name alone.
  const logClass = build && offeredFor({ name: build.class.name, ref: build.class })?.option;
  const startRow = build
    ? ((logClass ? named.find((r) => offeredFor(r)?.option === logClass) : undefined) ??
      named.find((r) => normalizeKey(r.name) === normalizeKey(build.class.name)))
    : named.length > 1
      ? c.startAnswer === null
        ? undefined
        : named[c.startAnswer]
      : named[0];
  const rowRef = (r: ClassRow): SheetRef =>
    offeredFor(r)?.ref ??
    r.ref ?? { kind: 'class' as const, key: normalizeKey(r.name), name: r.name };
  const startIndex = startRow ? sheet.classes.indexOf(startRow) : -1;
  const target = c.into || (startIndex >= 0 ? `row:${startIndex}` : '');
  const rowIndex = target.startsWith('row:') ? Number(target.slice(4)) : -1;
  const row = rowIndex >= 0 ? sheet.classes[rowIndex] : undefined;
  const cls = row ? offeredFor(row) : c.classes.find((x) => `new:${x.option.key}` === target);
  const current = named.flatMap((r) => {
    const o = offeredFor(r);
    return o ? [o.option] : [];
  });
  const newClasses = c.classes
    .filter((x) => !named.some((r) => offeredFor(r) === x))
    .map((x) => ({
      c: x,
      unmet: multiclassUnmet(x.option, current, sheet.abilities, c.prerequisites),
    }));
  return {
    named,
    offeredFor,
    rowRef,
    startRow,
    target,
    row,
    cls,
    isStart: !!row && row === startRow,
    level: (row?.level ?? 0) + 1,
    total: characterLevel(sheet) + 1,
    newClasses,
  };
}

/**
 * A class's subclasses at a level: whether this is the level that picks one, the ones offered,
 * and the one the character has in this class (the log's, or the one the sheet names).
 */
export function levelUpSubclass<S extends OfferedOption<SubclassOption>>(c: {
  build: CharacterBuild | undefined;
  cls: OfferedOption<ClassOption>;
  /** The sheet's row the level is in; undefined for a new class. */
  row: Pick<ClassRow, 'subclass'> | undefined;
  isStart: boolean;
  level: number;
  subclasses: readonly S[];
}): { atSubclass: boolean; subclasses: S[]; currentSub: S | undefined } {
  const option = c.cls.option;
  const subclasses = c.subclasses.filter(
    (s) => normalizeKey(s.option.of) === normalizeKey(option.name),
  );
  const logSubclass = !c.build
    ? undefined
    : c.isStart
      ? c.build.subclass
      : c.build.classes?.find((o) => o.class.key === c.cls.ref.key)?.subclass;
  const named = c.row?.subclass.trim() ? c.row.subclass : '';
  const currentSub = logSubclass
    ? subclasses.find((s) => s.option.key === logSubclass.key)
    : named
      ? subclasses.find(
          (s) =>
            s.option ===
            findSubclass(option, named, { subclasses: subclasses.map((x) => x.option) }),
        )
      : undefined;
  return { atSubclass: option.subclassLevel === c.level, subclasses, currentSub };
}

/**
 * The feats an ability score improvement may be traded for: not an epic boon, not a fighting
 * style, and not the Ability Score Improvement feat itself, which the +2 and +1 choices are.
 */
export function levelUpFeats<F extends Pick<FeatRecord, 'data' | 'displayName'>>(
  feats: readonly F[],
): F[] {
  return feats.filter(
    (f) =>
      featCategory(f) !== 'epicBoon' &&
      featCategory(f) !== 'fightingStyle' &&
      !/ability score improvement/i.test(f.displayName),
  );
}

export interface FeatAbilityChoice {
  /** The feat's own increase, as its text gives it (`featIncrease`). */
  increase: { abilities: Ability[]; max: number } | null;
  /** The abilities it may raise: those its text names that are not at its cap yet. */
  choices: Ability[];
  /** The one it raises: the only one there is, or the one asked for when it is among them. */
  pick: Ability | '';
}

/** A feat's own +1 (ADR 0085) for a character with these scores. */
export function featAbilityChoice(
  feat: Pick<FeatRecord, 'data'> | undefined,
  abilities: Readonly<Record<Ability, number>>,
  asked: Ability | '',
): FeatAbilityChoice {
  const increase = feat ? featIncrease(feat.data.text) : null;
  const choices = increase ? increase.abilities.filter((a) => abilities[a] < increase.max) : [];
  const pick: Ability | '' =
    choices.length === 1 ? choices[0]! : choices.includes(asked as Ability) ? asked : '';
  return { increase, choices, pick };
}

/**
 * The improvement picked at an ASI level, or null while what was picked is not enough: +2 needs
 * one ability, +1 two different ones, a feat the ability its own +1 raises when it has a choice.
 */
export function chosenImprovement(c: {
  atAsi: boolean;
  kind: 'plus2' | 'plus1' | 'feat';
  first: Ability | '';
  second: Ability | '';
  /** The feat picked, by ref and text. */
  feat: { ref: SheetRef; text: string } | undefined;
  featAbility: FeatAbilityChoice;
}): Improvement | null {
  if (!c.atAsi) return null;
  if (c.kind === 'plus2') return c.first ? { kind: 'plus2', ability: c.first } : null;
  if (c.kind === 'plus1') {
    return c.first && c.second && c.first !== c.second
      ? { kind: 'plus1', abilities: [c.first, c.second] }
      : null;
  }
  const { increase, choices, pick } = c.featAbility;
  return c.feat && (choices.length === 0 || pick)
    ? {
        kind: 'feat',
        feat: c.feat.ref,
        text: c.feat.text,
        ...(pick && increase ? { ability: pick, max: increase.max } : {}),
      }
    : null;
}

export interface LevelUpHitPoints {
  /** The Constitution modifier before this level's improvement. */
  con: number;
  /** The class's fixed hit points for a level. */
  fixed: number;
  /** What the level gives, fixed or rolled, Constitution included; null until a roll is made. */
  hitPoints: number | null;
  /** What a higher Constitution modifier adds, for every level, this one included. */
  conHp: number;
  /** What features that add hit points give for the new level (ADR 0085 §3). */
  featureHp: number;
  /** All the level adds, and the max HP after it; null until a roll is made. */
  gain: number | null;
  maxHp: number | null;
}

/** The hit points a level gives, as Level up shows them before it is taken. */
export function levelUpHitPoints(c: {
  sheet: Pick<Sheet, 'classes' | 'abilities' | 'features' | 'maxHp'>;
  cls: Pick<ClassOption, 'name' | 'hitDie'>;
  mode: 'fixed' | 'roll';
  /** The die's result, when one was rolled. */
  rolled: number | null;
  improvement: Improvement | null;
}): LevelUpHitPoints {
  const { sheet } = c;
  const con = scoreModifier(sheet.abilities.con);
  const fixed = fixedHitPointsPerLevel(c.cls.hitDie, con);
  const hitPoints =
    c.mode === 'fixed' ? fixed : c.rolled === null ? null : Math.max(1, c.rolled + con);
  const conHp = constitutionHitPoints(
    sheet.abilities,
    improvedAbilities(sheet.abilities, c.improvement ?? undefined),
    characterLevel(sheet) + 1,
  );
  const featureTotal = (classes: Sheet['classes'], features: Sheet['features']) =>
    featureHitPoints({ classes, features }).reduce((n, f) => n + f.hp, 0);
  // A feat taken as this level's improvement counts too: Level up adds it to the sheet.
  const feat = c.improvement?.kind === 'feat' ? c.improvement : null;
  const after = feat
    ? [...sheet.features, { id: '', name: feat.feat.name, from: '', text: feat.text }]
    : sheet.features;
  const featureHp =
    featureTotal([...sheet.classes, { name: c.cls.name, subclass: '', level: 1 }], after) -
    featureTotal(sheet.classes, sheet.features);
  const gain = hitPoints === null ? null : hitPoints + conHp + featureHp;
  return {
    con,
    fixed,
    hitPoints,
    conHp,
    featureHp,
    gain,
    maxHp: gain === null ? null : sheet.maxHp + gain,
  };
}

/**
 * New spells at a level: the class table's counts now, less what the sheet already has, and the
 * spells of the class's list the sheet does not have yet that those counts leave room for. With
 * `byList` (several classes, or a new one), the spells this class has are its own (ADR 0085
 * item 6): those that name it, and of those that name no class on the sheet, the ones on its list
 * when it is the `home` class (`homeCastingClass`), the class the sheet's untagged spells were
 * learned as. Without a `home`, every spell on its list counts. Otherwise every spell on the
 * sheet counts.
 */
export function levelUpSpells<S extends Pick<SpellRecord, 'key' | 'data'>>(c: {
  sheet: Pick<Sheet, 'spells' | 'abilities' | 'classes'>;
  cls: ClassOption;
  /** The class the sheet's spells that name none belong to; see `homeCastingClass`. */
  home?: string | null;
  /** The class's level after this one. */
  level: number;
  edition: CharacterEdition;
  spells: readonly S[];
  byList: boolean;
}): { more: { cantrips: number; prepared: number }; classSpells: S[] } {
  const { sheet, cls, level } = c;
  const legacy = c.edition === '2014';
  const casting = legacy ? castingAbilityOf(cls, '2014') : null;
  const legacyCounts = legacy
    ? spellCounts2014(cls, level, casting ? sheet.abilities[casting] : 10)
    : null;
  const now = legacyCounts
    ? { cantrips: legacyCounts.cantrips, prepared: legacyCounts.spellbook || legacyCounts.spells }
    : spellCounts(cls, level);
  const same = (a: string, b: string) => normalizeKey(a) === normalizeKey(b);
  const mine = c.byList
    ? sheet.spells.filter((s) => {
        // A spell learned as a class on the sheet is that class's, whatever lists it is on.
        const named = s.class?.trim();
        if (named && sheet.classes.some((r) => same(r.name, named))) return same(named, cls.name);
        if (c.home && !same(c.home, cls.name)) return false;
        const r = c.spells.find((x) => x.key === s.ref?.key);
        return !!r && spellOnClassList(r, cls.name);
      })
    : sheet.spells;
  const have = {
    cantrips: mine.filter((s) => s.level === 0).length,
    prepared: mine.filter((s) => s.level > 0).length,
  };
  const more = {
    cantrips: Math.max(0, now.cantrips - have.cantrips),
    prepared: Math.max(0, now.prepared - have.prepared),
  };
  // A spell typed by hand or read from a PDF is known by its name as a record's key is spelled.
  const known = new Set(sheet.spells.map((s) => s.ref?.key ?? normalizeKey(s.name)));
  const top = maxSpellLevel(cls, level, legacy ? '2014' : '2024');
  const classSpells = c.spells.filter(
    (s) =>
      spellOnClassList(s, cls.name) &&
      !known.has(s.key) &&
      (s.data.level === 0 ? more.cantrips > 0 : more.prepared > 0 && s.data.level <= top),
  );
  return { more, classSpells };
}

/**
 * The features a level adds, by the same tests `levelUpSheet` applies: not the level's choices
 * (`isChoiceFeature`), and not a feature the sheet lists, unless the class gives the name once
 * more at this level with other text (`featureIsNew`).
 */
export function newFeaturesAt(
  listed: readonly { name: string; text: string }[],
  cls: Pick<ClassOption, 'features'>,
  subclass: Pick<SubclassOption, 'features'> | undefined,
  level: number,
): Array<{ name: string; text: string }> {
  return [
    ...cls
      .features(level)
      .filter((f) => !isChoiceFeature(f.name))
      .filter((f) => featureIsNew(listed, f, featuresBelow(cls.features, level))),
    ...(subclass
      ? subclass
          .features(level)
          .filter((f) => featureIsNew(listed, f, featuresBelow(subclass.features, level)))
      : []),
  ];
}
