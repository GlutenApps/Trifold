import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  BackgroundRecord,
  ClassRecord,
  CompendiumRecord,
  ItemRecord,
  SpeciesRecord,
} from '@trifold/schema';
import {
  readBackground,
  readClass,
  readLegacyBackground,
  readLegacySpecies,
  buildSheet2014,
  deriveSheet,
  readRaces2014,
  readSpecies,
  spellCounts2014,
  spellSlots2014,
} from '@trifold/rules';

/**
 * The builder's readers against the bundled SRD 5.2.1 snapshot itself (docs/BUILDER.md), when it
 * has been fetched (`pnpm fetch:content`): every class, background and species reads.
 */
const SNAPSHOT = join(__dirname, '..', '..', '..', '..', 'resources', 'srd-2024.jsonl');
const records: CompendiumRecord[] = existsSync(SNAPSHOT)
  ? readFileSync(SNAPSHOT, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as CompendiumRecord)
  : [];

describe.skipIf(records.length === 0)('the builder reads the bundled SRD 5.2.1', () => {
  it('reads all 12 classes, with skills, equipment and a subclass level', () => {
    const classes = records.filter(
      (r): r is ClassRecord => r.kind === 'class' && !r.data.extra['subclassOf'],
    );
    expect(classes).toHaveLength(12);
    for (const c of classes) {
      const option = readClass(c);
      expect(option, c.displayName).not.toBeNull();
      expect(option!.saves, c.displayName).toHaveLength(2);
      expect(option!.skills.choose, c.displayName).toBeGreaterThan(0);
      expect(option!.equipment.length, c.displayName).toBeGreaterThanOrEqual(2);
      expect(option!.subclassLevel, c.displayName).toBe(3);
    }
    // Each class's saves as its core traits table writes them (Open5e's own field differs for the
    // Fighter and the Monk).
    const saves = Object.fromEntries(
      classes.map((c) => [c.displayName, [...readClass(c)!.saves].sort().join(' ')]),
    );
    expect(saves).toEqual({
      Barbarian: 'con str',
      Bard: 'cha dex',
      Cleric: 'cha wis',
      Druid: 'int wis',
      Fighter: 'con str',
      Monk: 'dex str',
      Paladin: 'cha wis',
      Ranger: 'dex str',
      Rogue: 'dex int',
      Sorcerer: 'cha con',
      Warlock: 'cha wis',
      Wizard: 'int wis',
    });
  });

  it('reads each class’s Ability Score Improvement levels', () => {
    const classes = records.filter(
      (r): r is ClassRecord => r.kind === 'class' && !r.data.extra['subclassOf'],
    );
    // 4, 8, 12 and 16 for every class, with the Fighter's and the Rogue's extra ones. Level 19
    // is not among them: there the SRD 5.2.1 gives an Epic Boon, a feature of its own.
    const usual = [4, 8, 12, 16];
    expect(
      Object.fromEntries(classes.map((c) => [c.displayName, readClass(c)!.asiLevels])),
    ).toEqual({
      Barbarian: usual,
      Bard: usual,
      Cleric: usual,
      Druid: usual,
      Fighter: [4, 6, 8, 12, 14, 16],
      Monk: usual,
      Paladin: usual,
      Ranger: usual,
      Rogue: [4, 8, 10, 12, 16],
      Sorcerer: usual,
      Warlock: usual,
      Wizard: usual,
    });
  });

  it('reads every background and species', () => {
    const backgrounds = records.filter((r): r is BackgroundRecord => r.kind === 'background');
    expect(backgrounds.length).toBeGreaterThan(0);
    for (const b of backgrounds) expect(readBackground(b), b.displayName).not.toBeNull();
    const species = records.filter((r): r is SpeciesRecord => r.kind === 'species');
    expect(species.length).toBeGreaterThan(0);
    for (const s of species) expect(readSpecies(s).speed, s.displayName).toBeGreaterThanOrEqual(25);
  });
});

const LEGACY = join(__dirname, '..', '..', '..', '..', 'resources', 'srd-2014.jsonl');
const legacy: CompendiumRecord[] = existsSync(LEGACY)
  ? readFileSync(LEGACY, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as CompendiumRecord)
  : [];

describe.skipIf(legacy.length === 0)(
  'the builder reads the bundled SRD 5.1 as legacy options',
  () => {
    it('reads every background, the base species with their speed, and leaves subraces out', () => {
      for (const b of legacy.filter((r): r is BackgroundRecord => r.kind === 'background')) {
        expect(readLegacyBackground(b).skills.length, b.displayName).toBeGreaterThan(0);
      }
      const species = legacy.filter((r): r is SpeciesRecord => r.kind === 'species');
      const read = species.flatMap((s) => {
        const option = readLegacySpecies(s);
        return option ? [option] : [];
      });
      expect(read.map((s) => s.name).sort()).toEqual([
        'Dragonborn',
        'Dwarf',
        'Elf',
        'Gnome',
        'Half-Elf',
        'Half-Orc',
        'Halfling',
        'Human',
        'Tiefling',
      ]);
      expect(read.find((s) => s.name === 'Dwarf')?.speed).toBe(25);
      expect(read.find((s) => s.name === 'Halfling')?.sizes).toEqual(['Small']);
    });
  },
);

/** The 2014 builder's readers against the bundled SRD 5.1 snapshot (docs/BUILDER.md, phase 8). */
const SNAPSHOT_2014 = join(__dirname, '..', '..', '..', '..', 'resources', 'srd-2014.jsonl');
const records2014: CompendiumRecord[] = existsSync(SNAPSHOT_2014)
  ? readFileSync(SNAPSHOT_2014, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as CompendiumRecord)
  : [];

describe.skipIf(records2014.length === 0)('the 2014 builder reads the bundled SRD 5.1', () => {
  const classes = () =>
    records2014.filter((r): r is ClassRecord => r.kind === 'class' && !r.data.extra['subclassOf']);

  it('reads all 12 classes, with skills, equipment lines and their subclass levels', () => {
    expect(classes()).toHaveLength(12);
    const levels: Record<string, number | null> = {};
    for (const c of classes()) {
      const option = readClass(c);
      expect(option, c.displayName).not.toBeNull();
      expect(option!.saves, c.displayName).toHaveLength(2);
      expect(option!.skills.choose, c.displayName).toBeGreaterThan(0);
      expect(option!.equipmentLines?.length, c.displayName).toBeGreaterThan(0);
      levels[c.displayName] = option!.subclassLevel;
    }
    expect(levels).toMatchObject({
      Cleric: 1,
      Sorcerer: 1,
      Warlock: 1,
      Wizard: 2,
      Druid: 2,
      Fighter: 3,
    });
  });

  it('reads each class’s Ability Score Improvement levels', () => {
    const usual = [4, 8, 12, 16, 19];
    expect(
      Object.fromEntries(classes().map((c) => [c.displayName, readClass(c)!.asiLevels])),
    ).toEqual({
      Barbarian: usual,
      Bard: usual,
      Cleric: usual,
      Druid: usual,
      Fighter: [4, 6, 8, 12, 14, 16, 19],
      Monk: usual,
      Paladin: usual,
      Ranger: usual,
      Rogue: [4, 8, 10, 12, 16, 19],
      Sorcerer: usual,
      Warlock: usual,
      Wizard: usual,
    });
  });

  it('reads the races with their subraces and increases', () => {
    const races = readRaces2014(
      records2014.filter((r): r is SpeciesRecord => r.kind === 'species'),
    );
    expect(races.map((r) => r.name)).toEqual([
      'Dragonborn',
      'Dwarf',
      'Elf',
      'Gnome',
      'Half-Elf',
      'Half-Orc',
      'Halfling',
      'Human',
      'Tiefling',
    ]);
    const dwarf = races.find((r) => r.name === 'Dwarf')!;
    expect(dwarf).toMatchObject({ speed: 25, size: 'Medium', increase: { fixed: { con: 2 } } });
    expect(dwarf.subraces.map((s) => [s.name, s.increase.fixed])).toEqual([
      ['Hill Dwarf', { wis: 1 }],
    ]);
    expect(races.find((r) => r.name === 'Half-Elf')!.increase).toEqual({
      fixed: { cha: 2 },
      choose: 2,
    });
    expect(races.find((r) => r.name === 'Halfling')!.subraces[0]!.name).toBe('Lightfoot');
  });

  it('builds a 1st-level fighter from the real records: chain mail is AC 16', () => {
    const fighter = readClass(classes().find((c) => c.displayName === 'Fighter')!)!;
    const races = readRaces2014(
      records2014.filter((r): r is SpeciesRecord => r.kind === 'species'),
    );
    const human = races.find((r) => r.name === 'Human')!;
    const acolyte = readLegacyBackground(
      records2014.find((r): r is BackgroundRecord => r.kind === 'background')!,
    );
    const items = new Map(
      records2014
        .filter((r): r is ItemRecord => r.kind === 'item')
        .map((r) => [r.displayName.toLowerCase(), r]),
    );
    const ref = (kind: 'class' | 'species' | 'background', key: string, name: string) => ({
      kind,
      key,
      name,
    });
    const { sheet } = buildSheet2014({
      cls: fighter,
      classRef: ref('class', fighter.key, fighter.name),
      race: human,
      raceRef: ref('species', human.key, human.name),
      chosen: [],
      background: acolyte,
      backgroundRef: ref('background', acolyte.key, acolyte.name),
      abilityMethod: 'standard',
      baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
      classSkills: ['athletics', 'perception'],
      languages: 'Common',
      classPicks: [0, 0, 0, 0],
      items,
    });
    // Human: +1 to every score. Chain mail (16) and no shield on option (a)(b)…
    expect(sheet.abilities).toEqual({ str: 16, dex: 14, con: 15, int: 9, wis: 13, cha: 11 });
    expect(sheet.maxHp).toBe(12);
    expect(deriveSheet(sheet).ac.value).toBeGreaterThanOrEqual(16);
    expect(sheet.slots).toEqual([]);
  });

  it('counts a wizard’s and a warlock’s spells at 1st level', () => {
    const option = (name: string) => readClass(classes().find((c) => c.displayName === name)!)!;
    expect(spellCounts2014(option('Wizard'), 1, 16)).toEqual({
      cantrips: 3,
      spells: 4,
      prepares: true,
      spellbook: 6,
    });
    expect(spellCounts2014(option('Warlock'), 1, 16)).toMatchObject({ cantrips: 2, spells: 2 });
    expect(spellSlots2014(option('Warlock'), 1, [])).toEqual([1]);
    expect(spellCounts2014(option('Bard'), 1, 14)).toMatchObject({ cantrips: 2, spells: 4 });
  });
});
