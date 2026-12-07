import type { Ability, CharacterBuild, ItemRecord, Sheet, SheetRef, Skill } from '@trifold/schema';
import {
  hitPointsAtFirstLevel,
  withBackgroundIncrease,
  type BackgroundOption,
  type SpeciesOption,
} from './build2024';
import { castingAbilityOf, spellSlots, type ClassOption } from './definitions';
import {
  applyFirstLevel,
  featureRow,
  firstLevelPicks,
  proficiencyLines,
  spellRow,
  startingSkills,
} from './buildShared';
import type { NewRowId } from './rowId';
import type { ChoicePick } from './srdChoices';
import { blankSheet, scoreModifier, withWorkedOutMaxHp } from './derive';
import { equipmentToSheet, readEquipmentText } from './equipment';

/**
 * The guided builder's last step (docs/BUILDER.md): its choices made into a 1st-level sheet and
 * the build record Level up follows. Pure: the screens hold the choices, this writes the sheet.
 */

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
  /** Makes the ids of the sheet's new rows; Trifold passes `ulid` (see `NewRowId`). */
  newId?: NewRowId;
}

export function buildSheet2024(c: BuildChoices): { sheet: Sheet; build: CharacterBuild } {
  const abilities = withBackgroundIncrease(c.baseScores, c.increase);
  const skills = startingSkills(c.background.skills, c.classSkills);
  const kit = [c.classEquipment, c.backgroundEquipment]
    .filter((o): o is string => !!o)
    .map((o) => readEquipmentText(o, '2024'));
  const gear = equipmentToSheet(
    kit.flatMap((k) => k.items),
    c.items ?? new Map(),
    abilities,
    c.newId,
  );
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
    otherProficiencies: proficiencyLines(c.cls, c.background, c.languages),
    maxHp: hitPointsAtFirstLevel(c.cls.hitDie, scoreModifier(abilities.con)),
    // Max HP worked out from here on (ADR 0085 §3): the first level's die at its maximum.
    hpLog: { rolls: [c.cls.hitDie] },
    speed: c.species.speed,
    spellcastingAbility: castingAbilityOf(c.cls, '2024'),
    equipment: gear.equipment,
    slots: spellSlots(c.cls, 1),
    // Pact Magic slots come back on a short rest (ADR 0074).
    ...(c.cls.casterType === 'PACT' ? { slotsOnShortRest: true } : {}),
    spells: (c.spells ?? []).map((s) => spellRow(s, s.level > 0, c.newId)),
    gp: kit.reduce((n, k) => n + k.gp, 0),
    attacks: gear.attacks,
    ...(gear.armor ? { armor: gear.armor } : {}),
    features: [
      ...c.cls.features(1).map((f) => featureRow(f.name, `${c.cls.name} 1`, f.text, c.newId)),
      ...c.species.traits.map((t) => featureRow(t.name, c.species.name, t.text, c.newId)),
      // A legacy background's origin feat is the player's pick (docs/BUILDER.md).
      ...(c.originFeat
        ? [
            {
              ...featureRow(c.originFeat.ref.name, c.background.name, c.originFeat.text, c.newId),
              ref: c.originFeat.ref,
            },
          ]
        : c.background.feat
          ? [featureRow(c.background.feat, c.background.name, c.featText ?? '', c.newId)]
          : []),
      ...(c.background.features ?? []).map((f) =>
        featureRow(f.name, c.background.name, f.text, c.newId),
      ),
    ],
  };
  // Choice features' picks, then limited uses at 1st level (ADR 0085).
  applyFirstLevel(sheet, c.cls, c.picks, c.newId);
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
    ...firstLevelPicks(c.picks),
  };
  // An origin feat that adds hit points counts from the start.
  return { sheet: withWorkedOutMaxHp(sheet), build };
}
