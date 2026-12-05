import type { Ability, CharacterBuild, ItemRecord, Sheet, SheetRef, Skill } from '@trifold/schema';
import {
  hitPointsAtFirstLevel,
  spellSlots,
  withBackgroundIncrease,
  type BackgroundOption,
  type ClassOption,
  type SpeciesOption,
} from './build2024';
import { castingAbility2014 } from './build2014';
import { applyPicks, type ChoicePick } from './srdChoices';
import { applyUses } from './srdUses';
import { blankSheet, scoreModifier, SKILL_NAMES, withWorkedOutMaxHp } from './derive';
import { equipmentToSheet, optionItems } from './equipment';

/**
 * The guided builder's last step (docs/BUILDER.md): its choices made into a 1st-level sheet and
 * the build record Level up follows. Pure: the screens hold the choices, this writes the sheet.
 */

const ABILITY_BY_NAME: Readonly<Record<string, Ability>> = {
  strength: 'str',
  dexterity: 'dex',
  constitution: 'con',
  intelligence: 'int',
  wisdom: 'wis',
  charisma: 'cha',
};

/** A skill's key from its name as the SRD writes it ("Sleight of Hand" → sleightOfHand). */
export function skillKey(name: string): Skill | null {
  const want = name.trim().toLowerCase();
  const hit = (Object.keys(SKILL_NAMES) as Skill[]).find(
    (k) => SKILL_NAMES[k].toLowerCase() === want,
  );
  return hit ?? null;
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
    .map((s) => ABILITY_BY_NAME[s.trim().toLowerCase()])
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

export interface BuildChoices {
  edition: '2024';
  cls: ClassOption;
  classRef: SheetRef;
  background: BackgroundOption;
  backgroundRef: SheetRef;
  /** The background's feat's text, from its feat record when there is one. */
  featText?: string;
  species: SpeciesOption;
  speciesRef: SheetRef;
  size: 'Small' | 'Medium';
  abilityMethod: CharacterBuild['abilityMethod'];
  baseScores: Record<Ability, number>;
  increase: NonNullable<CharacterBuild['increase']>;
  classSkills: Skill[];
  languages: string;
  /** The class's and the background's starting equipment options picked ("A: …"). */
  classEquipment?: string;
  backgroundEquipment?: string;
  /** The SRD's item records by lowercased name, to link equipment and read armour and weapons. */
  items?: ReadonlyMap<string, ItemRecord>;
  /** A legacy background's origin feat, picked by the player. */
  originFeat?: { ref: SheetRef; text: string };
  /** The cantrips and prepared spells picked, by record. */
  spells?: ReadonlyArray<{ ref: SheetRef; level: number }>;
  /** The options picked for the class's 1st-level choice features (ADR 0085), one entry each. */
  picks?: readonly ChoicePick[];
}

let nextId = 0;
const id = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(nextId += 1)}`;

export function buildSheet2024(c: BuildChoices): { sheet: Sheet; build: CharacterBuild } {
  const abilities = withBackgroundIncrease(c.baseScores, c.increase);
  const skills: Sheet['skills'] = {};
  for (const name of c.background.skills) {
    const key = skillKey(name);
    if (key) skills[key] = 'proficient';
  }
  for (const key of c.classSkills) skills[key] = 'proficient';
  const kit = [c.classEquipment, c.backgroundEquipment]
    .filter((o): o is string => !!o)
    .map(optionItems);
  const gear = equipmentToSheet(
    kit.flatMap((k) => k.items),
    c.items ?? new Map(),
    abilities,
  );
  const proficiencies = [
    c.cls.armor && `Armor: ${c.cls.armor}`,
    c.cls.weapons && `Weapons: ${c.cls.weapons}`,
    c.cls.tools && `Tools: ${c.cls.tools}`,
    c.background.tool && `Tool (${c.background.name}): ${c.background.tool}`,
    c.languages.trim() && `Languages: ${c.languages.trim()}`,
  ].filter(Boolean);
  const sheet: Sheet = {
    ...blankSheet(),
    species: c.species.name,
    speciesRef: c.speciesRef,
    background: c.background.name,
    backgroundRef: c.backgroundRef,
    classes: [{ name: c.cls.name, ref: c.classRef, subclass: '', level: 1 }],
    abilities,
    saves: [...c.cls.saves],
    skills,
    otherProficiencies: proficiencies.join('\n'),
    maxHp: hitPointsAtFirstLevel(c.cls.hitDie, scoreModifier(abilities.con)),
    // Max HP worked out from here on (ADR 0085 §3): the first level's die at its maximum.
    hpLog: { rolls: [c.cls.hitDie] },
    speed: c.species.speed,
    spellcastingAbility: castingAbilityOf(c.cls, '2024'),
    equipment: gear.equipment,
    slots: spellSlots(c.cls, 1),
    // Pact Magic slots come back on a short rest (ADR 0074).
    ...(c.cls.casterType === 'PACT' ? { slotsOnShortRest: true } : {}),
    spells: (c.spells ?? []).map((s) => ({
      id: id('spell'),
      name: s.ref.name,
      level: s.level,
      prepared: s.level > 0,
      ref: s.ref,
    })),
    gp: kit.reduce((n, k) => n + k.gp, 0),
    attacks: gear.attacks,
    ...(gear.armor ? { armor: gear.armor } : {}),
    features: [
      ...c.cls.features(1).map((f) => ({
        id: id('feature'),
        name: f.name,
        from: `${c.cls.name} 1`,
        text: f.text,
      })),
      ...c.species.traits.map((t) => ({
        id: id('feature'),
        name: t.name,
        from: c.species.name,
        text: t.text,
      })),
      // A legacy background's origin feat is the player's pick (docs/BUILDER.md).
      ...(c.originFeat
        ? [
            {
              id: id('feature'),
              name: c.originFeat.ref.name,
              from: c.background.name,
              text: c.originFeat.text,
              ref: c.originFeat.ref,
            },
          ]
        : c.background.feat
          ? [
              {
                id: id('feature'),
                name: c.background.feat,
                from: c.background.name,
                text: c.featText ?? '',
              },
            ]
          : []),
      ...(c.background.features ?? []).map((f) => ({
        id: id('feature'),
        name: f.name,
        from: c.background.name,
        text: f.text,
      })),
    ],
  };
  // Choice features' picks, then limited uses at 1st level (ADR 0085).
  applyPicks(sheet, c.picks ?? [], `${c.cls.name} 1`, () => id('feature'));
  applyUses(sheet.features, c.cls.uses?.(1, sheet.abilities) ?? []);
  const build: CharacterBuild = {
    edition: c.edition,
    class: c.classRef,
    background: c.backgroundRef,
    species: c.speciesRef,
    size: c.size,
    abilityMethod: c.abilityMethod,
    baseScores: { ...c.baseScores },
    increase: c.increase,
    classSkills: [...c.classSkills],
    hitPoints: [],
    improvements: [],
    ...(c.picks?.length
      ? { picks: c.picks.map((p) => ({ level: 1, feature: p.feature, option: p.option.name })) }
      : {}),
  };
  // An origin feat that adds hit points counts from the start.
  return { sheet: withWorkedOutMaxHp(sheet), build };
}
