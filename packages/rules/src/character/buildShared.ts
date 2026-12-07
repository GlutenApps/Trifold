import type { CharacterBuild, Sheet, SheetRef, Skill } from '@trifold/schema';
import type { BackgroundOption } from './build2024';
import type { ClassOption } from './definitions';
import { skillKey } from './derive';
import { newRowId, type NewRowId } from './rowId';
import { applyPicks, type ChoicePick } from './srdChoices';
import { applyUses } from './srdUses';

/**
 * What the two builders' last steps share (docs/BUILDER.md): the parts of a 1st-level sheet
 * that both editions write the same way. Each edition's own rules stay in `buildSheet2024` (2024)
 * and `buildSheet2014`.
 */

/** Skill proficiencies at 1st level: the background's by name, then the class skills picked. */
export function startingSkills(
  backgroundSkills: readonly string[],
  classSkills: readonly Skill[],
): Sheet['skills'] {
  const skills: Sheet['skills'] = {};
  for (const name of backgroundSkills) {
    const key = skillKey(name);
    if (key) skills[key] = 'proficient';
  }
  for (const key of classSkills) skills[key] = 'proficient';
  return skills;
}

/** The sheet's other proficiencies: the class's armour, weapons and tools, the background's tool, languages. */
export function proficiencyLines(
  cls: Pick<ClassOption, 'armor' | 'weapons' | 'tools'>,
  background: Pick<BackgroundOption, 'name' | 'tool'>,
  languages: string,
): string {
  return [
    cls.armor && `Armor: ${cls.armor}`,
    cls.weapons && `Weapons: ${cls.weapons}`,
    cls.tools && `Tools: ${cls.tools}`,
    background.tool && `Tool (${background.name}): ${background.tool}`,
    languages.trim() && `Languages: ${languages.trim()}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/** A feature row for a sheet, with a new id. */
export function featureRow(
  name: string,
  from: string,
  text: string,
  newId?: NewRowId,
): Sheet['features'][number] {
  return { id: newRowId('feature', newId), name, from, text };
}

/** A spell row for a sheet, with a new id: prepared unless it is a cantrip, or as `prepared` says. */
export function spellRow(
  s: { ref: SheetRef; level: number },
  prepared = s.level > 0,
  newId?: NewRowId,
): Sheet['spells'][number] {
  return { id: newRowId('spell', newId), name: s.ref.name, level: s.level, prepared, ref: s.ref };
}

/** The class's 1st-level choice features' picks on the sheet, then its limited uses (ADR 0085). */
export function applyFirstLevel(
  sheet: Sheet,
  cls: Pick<ClassOption, 'name' | 'uses'>,
  picks: readonly ChoicePick[] | undefined,
  newId?: NewRowId,
): void {
  applyPicks(sheet, picks ?? [], `${cls.name} 1`, () => newRowId('feature', newId));
  applyUses(sheet.features, cls.uses?.(1, sheet.abilities) ?? []);
}

/** The build record's entry for the picks made at 1st level; nothing without any. */
export function firstLevelPicks(
  picks: readonly ChoicePick[] | undefined,
): Pick<CharacterBuild, 'picks'> {
  return picks?.length
    ? { picks: picks.map((p) => ({ level: 1, feature: p.feature, option: p.option.name })) }
    : {};
}
