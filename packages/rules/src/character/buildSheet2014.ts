import type { Ability, CharacterBuild, ItemRecord, Sheet, SheetRef, Skill } from '@trifold/schema';
import {
  equipmentChoices2014,
  SUBCLASS_FEATURE_2014,
  withRaceIncrease,
  type Race2014,
  type Subrace2014,
} from './build2014';
import { hitPointsAtFirstLevel, type BackgroundOption } from './build2024';
import { castingAbilityOf, classSlots, type ClassOption, type SubclassOption } from './definitions';
import {
  applyFirstLevel,
  featureRow as feature,
  firstLevelPicks,
  proficiencyLines,
  spellRow,
  startingSkills,
} from './buildShared';
import type { NewRowId } from './rowId';
import type { ChoicePick } from './srdChoices';
import { applyUses } from './srdUses';
import { blankSheet, scoreModifier, withWorkedOutMaxHp } from './derive';
import {
  equipmentTextStyle,
  equipmentToSheet,
  readEquipmentText,
  type EquipmentLine,
} from './equipment';

/**
 * The 2014 builder's last step (docs/BUILDER.md, phase 8): its choices made into a 1st-level
 * sheet and the build record Level up follows. The race raises the scores; the background gives
 * skills, equipment and its feature, no increase and no feat. Pure.
 */
export interface BuildChoices2014 {
  cls: ClassOption;
  classRef: SheetRef;
  /** A subclass chosen at 1st level (cleric, sorcerer, warlock). */
  subclass?: { option: SubclassOption; ref: SheetRef };
  race: Race2014;
  raceRef: SheetRef;
  subrace?: Subrace2014;
  subraceRef?: SheetRef;
  /** The +1s a race lets the player place (Half-Elf). */
  chosen: Ability[];
  /** An SRD 5.1 background, or a 2024 one used the 2014 way (its skills, tool and kit). */
  background: BackgroundOption;
  backgroundRef: SheetRef;
  abilityMethod: CharacterBuild['abilityMethod'];
  baseScores: Record<Ability, number>;
  classSkills: Skill[];
  languages: string;
  /** Which choice was taken on each of the class's equipment lines (0 for (a)). */
  classPicks: number[];
  /** The background's kit: an SRD 5.1 background's list, or a 2024 one's option picked. */
  backgroundKit?: string;
  items?: ReadonlyMap<string, ItemRecord>;
  /** Cantrips and spells picked; `prepared` false for a wizard's spellbook spells not prepared. */
  spells?: ReadonlyArray<{ ref: SheetRef; level: number; prepared?: boolean }>;
  /** The options picked for the class's 1st-level choice features (ADR 0085), one entry each. */
  picks?: readonly ChoicePick[];
  /** Makes the ids of the sheet's new rows; Trifold passes `ulid` (see `NewRowId`). */
  newId?: NewRowId;
}

export function buildSheet2014(c: BuildChoices2014): { sheet: Sheet; build: CharacterBuild } {
  const abilities = withRaceIncrease(c.baseScores, c.race, c.subrace ?? null, c.chosen);
  const skills = startingSkills(c.background.skills, c.classSkills);

  // The class's lines, each its chosen option; then the background's kit.
  const lines: EquipmentLine[] = [];
  let gp = 0;
  (c.cls.equipmentLines ?? []).forEach((line, i) => {
    const choices = equipmentChoices2014(line);
    const got = readEquipmentText(
      choices[Math.min(c.classPicks[i] ?? 0, choices.length - 1)]!,
      '2014',
    );
    lines.push(...got.items);
    gp += got.gp;
  });
  const kit = c.backgroundKit ?? c.background.equipment[0] ?? '';
  if (kit) {
    // A 2024 background's kit is a lettered option; an SRD 5.1 one is prose.
    const got = readEquipmentText(kit, equipmentTextStyle(kit));
    lines.push(...got.items);
    gp += got.gp;
  }
  const gear = equipmentToSheet(lines, c.items ?? new Map(), abilities, c.newId);

  const casting = castingAbilityOf(c.cls, '2014');

  const sheet: Sheet = {
    ...blankSheet(),
    species: c.subrace ? c.subrace.name : c.race.name,
    speciesRef: c.subraceRef ?? c.raceRef,
    background: c.background.name,
    backgroundRef: c.backgroundRef,
    classes: [
      {
        name: c.cls.name,
        ref: c.classRef,
        subclass: c.subclass?.option.name ?? '',
        ...(c.subclass ? { subclassRef: c.subclass.ref } : {}),
        level: 1,
      },
    ],
    abilities,
    saves: [...c.cls.saves],
    skills,
    otherProficiencies: proficiencyLines(c.cls, c.background, c.languages),
    maxHp: hitPointsAtFirstLevel(c.cls.hitDie, scoreModifier(abilities.con)),
    // Max HP worked out from here on (ADR 0085 §3): the first level's die at its maximum.
    hpLog: { rolls: [c.cls.hitDie] },
    speed: c.race.speed,
    spellcastingAbility: casting,
    equipment: gear.equipment,
    slots: classSlots(c.cls, 1, '2014'),
    ...(c.cls.casterType === 'PACT' ? { slotsOnShortRest: true } : {}),
    spells: (c.spells ?? []).map((s) => spellRow(s, s.level > 0 && s.prepared !== false, c.newId)),
    gp,
    attacks: gear.attacks,
    ...(gear.armor ? { armor: gear.armor } : {}),
    features: [
      // Not the heading that says to pick a subclass: the class row names the one picked.
      ...c.cls
        .features(1)
        .filter((f) => !SUBCLASS_FEATURE_2014.test(f.name.trim()))
        .map((f) => feature(f.name, `${c.cls.name} 1`, f.text, c.newId)),
      ...(c.subclass?.option.features(1) ?? []).map((f) =>
        feature(f.name, `${c.subclass!.option.name} 1`, f.text, c.newId),
      ),
      ...c.race.traits.map((t) => feature(t.name, c.race.name, t.text, c.newId)),
      ...(c.subrace?.traits ?? []).map((t) => feature(t.name, c.subrace!.name, t.text, c.newId)),
      ...(c.background.features ?? []).map((f) =>
        feature(f.name, c.background.name, f.text, c.newId),
      ),
    ],
  };
  // Choice features' picks, then limited uses at 1st level (ADR 0085).
  applyFirstLevel(sheet, c.cls, c.picks, c.newId);
  if (c.subclass) applyUses(sheet.features, c.subclass.option.uses?.(1, sheet.abilities) ?? []);
  const build: CharacterBuild = {
    edition: '2014',
    class: c.classRef,
    background: c.backgroundRef,
    species: c.raceRef,
    size: c.race.size,
    abilityMethod: c.abilityMethod,
    baseScores: { ...c.baseScores },
    race2014: { ...(c.subraceRef ? { subrace: c.subraceRef } : {}), chosen: [...c.chosen] },
    classSkills: [...c.classSkills],
    hitPoints: [],
    ...(c.subclass ? { subclass: c.subclass.ref } : {}),
    improvements: [],
    ...firstLevelPicks(c.picks),
  };
  // A race trait that adds hit points counts from the start.
  return { sheet: withWorkedOutMaxHp(sheet), build };
}
