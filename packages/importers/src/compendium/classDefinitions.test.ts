import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkSheet,
  readClassDefinitions,
  spellSlots,
  trailingGroup,
  type ClassDefinitions,
} from '@trifold/rules';
import { Sheet, type ClassRecord } from '@trifold/schema';
import { describe, expect, it } from 'vitest';
import { parseCompendiumXml } from './index';

const FIXTURES = join(__dirname, '..', '..', '..', '..', 'fixtures');

function definitions(file: string): ClassDefinitions & { records: ClassRecord[] } {
  let ids = 0;
  const { records } = parseCompendiumXml(readFileSync(file, 'utf8'), {
    sourceId: 'src-test',
    defaultEdition: '2014',
    edition2024Books: [],
    newId: () => `id-${(ids += 1)}`,
  });
  const classes = records.filter((r): r is ClassRecord => r.kind === 'class');
  const read = classes.map(readClassDefinitions);
  return {
    records: classes,
    classes: read.flatMap((d) => d.classes),
    subclasses: read.flatMap((d) => d.subclasses),
  };
}

const names = (fs: Array<{ name: string }>) => fs.map((f) => f.name);

describe('class definitions from an imported book (ADR 0085, DATA-FORMATS.md §2.12)', () => {
  const defs = definitions(join(FIXTURES, 'class-sample.xml'));
  const cleric = defs.classes.find((c) => c.key === 'cleric')!;
  const fighter = defs.classes.find((c) => c.key === 'fighter')!;
  const sub = (name: string) => defs.subclasses.find((s) => s.name === name)!;

  it('reads a bracket group whole, nested or not', () => {
    expect(trailingGroup('Improved Critical (Champion (Test))')).toEqual({
      head: 'Improved Critical',
      group: 'Champion (Test)',
    });
    expect(trailingGroup('Second Wind')).toBeNull();
  });

  it('reads the core traits, and merges every block of a level', () => {
    expect(cleric).toMatchObject({
      name: 'Cleric',
      hitDie: 8,
      saves: ['wis', 'cha'],
      subclassLevel: 3,
      asiLevels: [4],
    });
    expect(fighter.saves).toEqual(['str', 'con']);
    // The level prefix goes; the intro and the choice options are not features of their own,
    // nor are the parts of a feature the class has.
    expect(names(cleric.features(1))).toEqual(['Spellcasting', 'Divine Order']);
    expect(names(cleric.features(2))).toEqual(['Channel Divinity']);
    expect(names(cleric.features(3))).toEqual(['Cleric Subclass']);
    expect(fighter.subclassLevel).toBe(3);
  });

  it('groups subclass features by their bracket, or by their block', () => {
    expect(defs.subclasses.map((s) => [s.of, s.name])).toEqual([
      ['Cleric', 'Life Domain'],
      ['Cleric', 'Life Domain (Test)'],
      ['Fighter', 'Champion'],
      ['Fighter', 'Spellblade (Test)'],
    ]);
    expect(names(sub('Life Domain').features(3))).toEqual(['Disciple of Life', 'Preserve Life']);
    expect(names(sub('Life Domain').features(6))).toEqual(['Blessed Healer']);
    expect(names(sub('Life Domain (Test)').features(3))).toEqual([
      'Disciple of Life',
      'Mending Word',
    ]);
  });

  it('reads slots, cantrips first, and a casting subclass’s own', () => {
    expect(cleric.casterType).toBe('FULL');
    expect(spellSlots(cleric, 3)).toEqual([4, 2]);
    expect(spellSlots(cleric, 5)).toEqual([4, 2]); // the latest level the book writes
    expect(cleric.column('Cantrips', 1)).toBe('3');
    expect(fighter.casterType).toBe('NONE');
    expect(fighter.slots).toBeUndefined();
    expect(sub('Spellblade (Test)').slots?.(3)).toEqual([2]);
    expect(sub('Spellblade (Test)').slots?.(2)).toEqual([]);
    expect(sub('Champion').slots).toBeUndefined();
  });

  it('reads limited uses from counters, a subclass’s own among them', () => {
    expect(cleric.uses?.(1)).toEqual([]); // Spells Prepared counts spells, not uses
    expect(cleric.uses?.(2)).toEqual([{ name: 'Channel Divinity', max: 2, reset: 'short' }]);
    expect(cleric.uses?.(5)).toEqual([{ name: 'Channel Divinity', max: 2, reset: 'short' }]);
    expect(cleric.uses?.(6)).toEqual([{ name: 'Channel Divinity', max: 3, reset: 'short' }]);
    expect(sub('Life Domain (Test)').uses?.(3)).toEqual([
      { name: 'Mending Word', max: 2, reset: 'long' },
    ]);
    expect(sub('Life Domain').uses).toBeUndefined();
    expect(fighter.uses).toBeUndefined();
    // A spells counter is the class table's prepared spells.
    expect(cleric.column('Prepared Spells', 2)).toBe('4');
    expect(cleric.column('Prepared Spells', 3)).toBe('6');
  });

  it('reads choice features, equipment, the primary ability and books', () => {
    expect(cleric.choices?.(1)).toEqual([
      {
        feature: 'Divine Order',
        options: [
          { name: 'Protector', text: 'One choice.' },
          { name: 'Thaumaturge', text: 'The other choice.' },
        ],
      },
    ]);
    // Channel Divinity's parts come with it: nothing to choose.
    expect(cleric.choices?.(2)).toEqual([]);
    expect(cleric.choices?.(7)?.map((c) => [c.feature, c.options.map((o) => o.name)])).toEqual([
      ['Blessed Strikes', ['Divine Strike', 'Potent Spellcasting']],
    ]);
    expect(names(cleric.features(7))).toEqual(['Blessed Strikes']);
    expect(cleric.equipment).toEqual(['A: Mace, Shield, and 7 GP', 'B: 110 GP']);
    expect(cleric.primaryAbility).toBe('Wisdom');
    expect(sub('Life Domain (Test)').book).toBe('Test Book');
    // The Source line is read as every record's is (§2.9): "pg." and ", page" are the page, and
    // a tag after the page belongs to the book.
    expect(sub('Life Domain').book).toBe('Field Guide');
    expect(sub('Spellblade (Test)').book).toBe('Test Book');
    expect(sub('Champion').book).toBe('Field Guide (Homebrew)');
    expect(sub('Life Domain (Test)').sourceId).toBe('src-test');
  });

  it('checks a sheet against them', () => {
    const sheet = (over: Record<string, unknown>) =>
      Sheet.parse({
        classes: [{ name: 'Fighter', subclass: 'Spellblade', level: 3 }],
        abilities: { str: 16, dex: 13, con: 14, int: 12, wis: 10, cha: 8 },
        maxHp: 28,
        saves: ['str', 'con'],
        slots: [2],
        features: [
          { id: 'a', name: 'Second Wind' },
          { id: 'b', name: 'Action Surge' },
        ],
        ...over,
      });
    // "Spellblade" names the made-up subclass by its name without the bracket.
    expect(checkSheet(sheet({}), defs, '2024')).toEqual([]);
    expect(checkSheet(sheet({ slots: [3] }), defs, '2024')).toEqual([
      expect.objectContaining({
        kind: 'slots',
        rules: 'A Spellblade (Test) Fighter 3 has 2 1st; the sheet has 3 1st.',
      }),
    ]);
    // The option picked names a choice; a feature's parts are not asked for.
    const life = checkSheet(
      sheet({
        classes: [{ name: 'Cleric', subclass: 'Life Domain', level: 3 }],
        saves: ['wis', 'cha'],
        maxHp: 20,
        slots: [4, 2],
        features: [
          { id: 'a', name: 'Divine Order: Protector' },
          { id: 'b', name: 'Channel Divinity (2/Short Rest)' },
          { id: 'c', name: 'Disciple of Life' },
        ],
      }),
      defs,
      '2024',
    );
    expect(life).toEqual([
      expect.objectContaining({
        kind: 'missingFeatures',
        rules: 'Not on the sheet: Preserve Life. A Cleric 3 has it.',
      }),
    ]);
  });
});

const cleric = (defs: ClassDefinitions) => defs.classes.find((c) => c.key === 'cleric')!;

/** The real file, when there is one (git-ignored; never committed). */
const LOCAL = join(FIXTURES, 'local', 'classes-5.5e.local.xml');

describe.skipIf(!existsSync(LOCAL))('class definitions from the local class file', () => {
  it('reads every class, and gives each base class its subclasses', () => {
    const defs = definitions(LOCAL);
    expect(defs.classes.length).toBe(defs.records.length);
    for (const cls of defs.classes) {
      const level1 = cls.features(1);
      expect(level1.length, cls.name).toBeGreaterThan(0);
      for (let l = 1; l <= 20; l += 1) {
        for (const f of cls.features(l)) expect(f.name, cls.name).not.toMatch(/^level\s*\d/i);
      }
    }
    for (const key of ['fighter', 'wizard', 'cleric']) {
      const cls = defs.classes.find((c) => c.key === key)!;
      expect(cls.subclassLevel, key).toBe(3);
      expect(defs.subclasses.filter((s) => s.of === cls.name).length, key).toBeGreaterThan(3);
    }
    const wizard = defs.classes.find((c) => c.key === 'wizard')!;
    expect(spellSlots(wizard, 20)).toEqual([4, 3, 3, 3, 3, 2, 2, 1, 1]);
    const warlock = defs.classes.find((c) => c.key === 'warlock')!;
    expect(warlock.casterType).toBe('PACT');
    const fighterSubs = defs.subclasses.filter((s) => s.of === 'Fighter' && s.slots);
    expect(fighterSubs.length).toBeGreaterThan(0);
    const barbarian = defs.classes.find((c) => c.key === 'barbarian')!;
    expect(barbarian.uses?.(3)).toContainEqual({ name: 'Rage', max: 3, reset: 'long' });
    expect(barbarian.equipment.length).toBeGreaterThan(1);
    expect(
      cleric(defs)
        .choices?.(1)
        .map((c) => c.feature),
    ).toContain('Divine Order');
  });
});
