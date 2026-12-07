import { describe, expect, it } from 'vitest';
import { Sheet } from '@trifold/schema';
import type { BackgroundOption, SpeciesOption } from './build2024';
import { buildSheet2024 } from './buildSheet2024';
import { castingAbilityOf, spellcastingAbilityOf, type ClassOption } from './definitions';
import { deriveSheet, skillKey } from './derive';
import { srdUses } from './srdUses';

const cleric: ClassOption = {
  key: 'cleric',
  name: 'Cleric',
  hitDie: 8,
  saves: ['wis', 'cha'],
  skills: { choose: 2, from: ['History', 'Insight', 'Medicine', 'Persuasion', 'Religion'] },
  armor: 'Light and Medium armor and Shields',
  weapons: 'Simple weapons',
  tools: '',
  equipment: ['A: Mace, 7 GP', 'B: 110 GP'],
  primaryAbility: 'Wisdom',
  casterType: 'FULL',
  subclassLevel: 3,
  asiLevels: [4, 8],
  column: () => '',
  features: (level) =>
    level === 1 ? [{ name: 'Spellcasting', text: 'You can cast Cleric spells.' }] : [],
};
const sage: BackgroundOption = {
  key: 'sage',
  name: 'Sage',
  abilities: ['con', 'int', 'wis'],
  feat: 'Magic Initiate (Wizard)',
  featName: 'Magic Initiate',
  skills: ['Arcana', 'History'],
  tool: 'Calligrapher’s Supplies',
  equipment: ['A: Quarterstaff, 8 GP', 'B: 50 GP'],
};
const dwarf: SpeciesOption = {
  key: 'dwarf',
  name: 'Dwarf',
  sizes: ['Medium'],
  speed: 30,
  traits: [{ name: 'Darkvision', text: 'You have Darkvision with a range of 120 feet.' }],
};
const ref = (kind: 'class' | 'background' | 'species', key: string, name: string) => ({
  kind,
  key,
  name,
});

describe('the guided builder writes a sheet (docs/BUILDER.md)', () => {
  it('makes a 1st-level sheet from its choices', () => {
    const { sheet, build } = buildSheet2024({
      edition: '2024',
      cls: cleric,
      classRef: ref('class', 'cleric', 'Cleric'),
      background: sage,
      backgroundRef: ref('background', 'sage', 'Sage'),
      featText: 'You learn two cantrips.',
      species: dwarf,
      speciesRef: ref('species', 'dwarf', 'Dwarf'),
      size: 'Medium',
      abilityMethod: 'standard',
      baseScores: { str: 10, dex: 12, con: 14, int: 8, wis: 15, cha: 13 },
      increase: { plus2: 'wis', plus1: 'con' },
      classSkills: ['insight', 'medicine'],
      languages: 'Common, Dwarvish',
    });
    expect(Sheet.parse(sheet)).toBeTruthy();
    expect(sheet.abilities).toMatchObject({ wis: 17, con: 15 });
    expect(sheet.classes).toEqual([
      {
        name: 'Cleric',
        ref: { kind: 'class', key: 'cleric', name: 'Cleric' },
        subclass: '',
        level: 1,
      },
    ]);
    expect(sheet.saves).toEqual(['wis', 'cha']);
    // The background's skills and the class's picks.
    expect(sheet.skills).toEqual({
      arcana: 'proficient',
      history: 'proficient',
      insight: 'proficient',
      medicine: 'proficient',
    });
    // Hit die maximum plus Con at 1st level.
    expect(sheet.maxHp).toBe(10);
    // The die goes in the hit point log, so Constitution changes follow (ADR 0085 item 4c).
    expect(sheet.hpLog).toEqual({ rolls: [8] });
    expect(sheet.speed).toBe(30);
    expect(sheet.spellcastingAbility).toBe('wis');
    expect(sheet.otherProficiencies).toContain('Armor: Light and Medium armor and Shields');
    expect(sheet.otherProficiencies).toContain('Languages: Common, Dwarvish');
    expect(sheet.features.map((f) => `${f.name} (${f.from})`)).toEqual([
      'Spellcasting (Cleric 1)',
      'Darkvision (Dwarf)',
      'Magic Initiate (Wizard) (Sage)',
    ]);
    expect(sheet.overrides).toEqual({});
    expect(deriveSheet(sheet).spellSaveDc?.value).toBe(13);
    expect(build).toMatchObject({
      class: { key: 'cleric' },
      abilityMethod: 'standard',
      baseScores: { wis: 15 },
      increase: { plus2: 'wis', plus1: 'con' },
      classSkills: ['insight', 'medicine'],
      hitPoints: [],
    });
  });

  it('sets an SRD class’s limited uses at 1st level, after the ability increase (ADR 0085)', () => {
    const bard: ClassOption = {
      ...cleric,
      key: 'bard',
      name: 'Bard',
      features: (level) =>
        level === 1 ? [{ name: 'Bardic Inspiration', text: 'You can inspire others.' }] : [],
      uses: srdUses('bard', '2024', () => ''),
    };
    const { sheet } = buildSheet2024({
      edition: '2024',
      cls: bard,
      classRef: ref('class', 'bard', 'Bard'),
      background: sage,
      backgroundRef: ref('background', 'sage', 'Sage'),
      species: dwarf,
      speciesRef: ref('species', 'dwarf', 'Dwarf'),
      size: 'Medium',
      abilityMethod: 'standard',
      baseScores: { str: 8, dex: 12, con: 14, int: 10, wis: 13, cha: 15 },
      increase: { plus2: 'cha', plus1: 'con' },
      classSkills: [],
      languages: 'Common',
      featText: '',
    });
    // Charisma 17 after the background's +2: three uses.
    expect(sheet.features.find((f) => f.name === 'Bardic Inspiration')?.uses).toEqual({
      max: 3,
      used: 0,
      reset: 'long',
    });
  });

  it('gives every new row an id from newId when one is given', () => {
    let n = 0;
    const { sheet } = buildSheet2024({
      edition: '2024',
      cls: cleric,
      classRef: ref('class', 'cleric', 'Cleric'),
      background: sage,
      backgroundRef: ref('background', 'sage', 'Sage'),
      species: dwarf,
      speciesRef: ref('species', 'dwarf', 'Dwarf'),
      size: 'Medium',
      abilityMethod: 'standard',
      baseScores: { str: 8, dex: 12, con: 14, int: 10, wis: 15, cha: 13 },
      increase: { plus2: 'wis', plus1: 'con' },
      classSkills: [],
      languages: 'Common',
      featText: '',
      classEquipment: 'A: Mace, 7 GP',
      spells: [{ ref: { kind: 'spell', key: 'light', name: 'Light' }, level: 0 }],
      newId: () => `ID${(n += 1)}`,
    });
    const ids = [...sheet.features, ...sheet.spells, ...sheet.equipment].map((r) => r.id);
    expect(ids.length).toBeGreaterThan(3);
    expect(ids.every((id) => /^ID\d+$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('takes a legacy background’s picked origin feat and keeps its feature', () => {
    const { sheet } = buildSheet2024({
      edition: '2024',
      cls: cleric,
      classRef: ref('class', 'cleric', 'Cleric'),
      background: {
        ...sage,
        abilities: [],
        feat: '',
        featName: '',
        legacy: true,
        features: [{ name: 'Researcher', text: 'You know where to look.' }],
      },
      backgroundRef: ref('background', 'sage', 'Sage'),
      originFeat: {
        ref: { kind: 'feat', key: 'alert', name: 'Alert' },
        text: 'A bonus to Initiative.',
      },
      species: dwarf,
      speciesRef: ref('species', 'dwarf', 'Dwarf'),
      size: 'Medium',
      abilityMethod: 'standard',
      baseScores: { str: 10, dex: 12, con: 14, int: 8, wis: 15, cha: 13 },
      increase: { all: ['str', 'dex', 'wis'] },
      classSkills: [],
      languages: 'Common',
    });
    expect(sheet.abilities).toMatchObject({ str: 11, dex: 13, wis: 16 });
    expect(sheet.features.filter((f) => f.from === 'Sage').map((f) => f.name)).toEqual([
      'Alert',
      'Researcher',
    ]);
  });

  it('reads skill names and a caster’s ability', () => {
    expect(skillKey('Sleight of Hand')).toBe('sleightOfHand');
    expect(skillKey('animal handling')).toBe('animalHandling');
    expect(skillKey('Cooking')).toBeNull();
    expect(
      spellcastingAbilityOf({ casterType: 'HALF', primaryAbility: 'Strength and Charisma' }),
    ).toBe('cha');
    expect(
      spellcastingAbilityOf({ casterType: 'HALF', primaryAbility: 'Dexterity and Wisdom' }),
    ).toBe('wis');
    expect(spellcastingAbilityOf({ casterType: 'NONE', primaryAbility: 'Strength' })).toBeNull();
  });

  it('believes a record that names its casting ability, when the class casts', () => {
    const book = { name: 'Lamplighter', primaryAbility: '', castingAbility: 'wis' as const };
    // No Primary Ability line and not an SRD 5.1 name: only the record says.
    expect(castingAbilityOf({ ...book, casterType: 'FULL' }, '2024')).toBe('wis');
    expect(castingAbilityOf({ ...book, casterType: 'HALF' }, '2014')).toBe('wis');
    // A class that casts nothing itself may carry one for a casting subclass: not its own.
    expect(castingAbilityOf({ ...book, casterType: 'NONE' }, '2024')).toBeNull();
    expect(castingAbilityOf({ ...book, casterType: 'NONE' }, '2014')).toBeNull();
    // Without the field, each edition reads as before.
    const plain = { casterType: 'FULL' as const, primaryAbility: 'Intelligence' };
    expect(castingAbilityOf({ ...plain, name: 'Wizard' }, '2024')).toBe('int');
    expect(castingAbilityOf({ ...plain, name: 'Cleric', primaryAbility: '' }, '2014')).toBe('wis');
  });
});
