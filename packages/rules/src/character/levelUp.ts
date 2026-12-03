import type { Ability, CharacterBuild, ClassRecord, Sheet, SheetRef } from '@trifold/schema';
import { spellSlots, type ClassOption } from './build2024';
import { spellSlots2014 } from './build2014';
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
}

/** Features a level lists that are not features to keep on a sheet: the choices made here. */
const CHOICE_FEATURE = /^(ability score improvement|.* subclass(es)?)$/i;

let nextId = 0;
const id = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(nextId += 1)}`;

/** The class level a sheet made by the builder is at. */
export function builtLevel(sheet: Pick<Sheet, 'classes'>): number {
  return sheet.classes[0]?.level ?? 1;
}

export function levelUpSheet(c: LevelUpChoices): { sheet: Sheet; build: CharacterBuild } {
  const level = Math.min(20, builtLevel(c.sheet) + 1);
  const imp = c.improvement;
  const abilities = improvedAbilities(c.sheet.abilities, imp);

  const features = [...c.sheet.features];
  for (const f of c.cls.features(level)) {
    if (CHOICE_FEATURE.test(f.name)) continue;
    features.push({
      id: id('feature'),
      name: f.name,
      from: `${c.cls.name} ${level}`,
      text: f.text,
    });
  }
  if (c.subclass) {
    for (const f of c.subclass.option.features(level)) {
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

  const first = c.sheet.classes[0];
  const classes: Sheet['classes'] = first
    ? [
        {
          ...first,
          level,
          ...(c.subclass ? { subclass: c.subclass.option.name } : {}),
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
