import { describe, expect, it } from 'vitest';
import { Sheet, type CharacterBuild } from '@trifold/schema';
import { castingByClass, homeCastingClass, spellAbility, withClassAbilities } from './classCasting';
import type { ClassOption } from './definitions';
import { deriveSheet } from './derive';
import { levelUpSheet } from './levelUp';

const caster = (key: string, name: string, castingAbility: ClassOption['castingAbility']) =>
  ({
    key,
    name,
    hitDie: 8,
    saves: [],
    skills: { choose: 2, from: [] },
    armor: '',
    weapons: '',
    tools: '',
    equipment: [],
    primaryAbility: '',
    casterType: 'FULL',
    castingAbility,
    subclassLevel: 3,
    asiLevels: [4],
    column: () => '',
    features: () => [],
  }) satisfies ClassOption;

const wizard = caster('wizard', 'Wizard', 'int');
const cleric = caster('cleric', 'Cleric', 'wis');
const fighter: ClassOption = { ...caster('fighter', 'Fighter', undefined), casterType: 'NONE' };

const sheetOf = (over: Partial<Sheet>) =>
  Sheet.parse({
    abilities: { str: 10, dex: 12, con: 14, int: 16, wis: 13, cha: 8 },
    spellcastingAbility: 'int',
    ...over,
  });

describe('a spellcasting ability per casting class (ADR 0085 item 6)', () => {
  it('names the class a spell with no class belongs to: the one casting with the sheet’s ability', () => {
    const casts: Record<string, 'int' | 'cha' | null> = {
      Fighter: null,
      Sorcerer: 'cha',
      Wizard: 'int',
    };
    const abilityOf = (r: { name: string }) => casts[r.name] ?? null;
    const rows = [
      { name: 'Fighter', level: 2 },
      { name: 'Wizard', level: 1 },
      { name: 'Sorcerer', level: 5 },
    ];
    const sheet = (spellcastingAbility: 'int' | 'cha' | null) =>
      Sheet.parse({ classes: rows, spellcastingAbility });
    expect(homeCastingClass(sheet('cha'), abilityOf)).toBe('Sorcerer');
    // None casting with the sheet’s: the first that casts.
    expect(homeCastingClass(sheet(null), abilityOf)).toBe('Wizard');
    expect(homeCastingClass(Sheet.parse({ classes: [rows[0]] }), abilityOf)).toBeNull();
  });

  it('gives each casting class its own spell attack and save DC once two cast', () => {
    const one = sheetOf({ classes: [{ name: 'Wizard', level: 3, subclass: '' }] });
    expect(castingByClass(one, deriveSheet(one))).toEqual([]);

    const two = sheetOf({
      classes: [
        { name: 'Wizard', level: 3, subclass: '', spellcastingAbility: 'int' },
        { name: 'Cleric', level: 2, subclass: '', spellcastingAbility: 'wis' },
      ],
      overrides: { spellAttack: 9 },
    });
    // Level 5: proficiency +3; Int +3, Wis +1.
    const out = castingByClass(two, deriveSheet(two));
    expect(out.map((c) => [c.name, c.ability, c.spellAttack.value, c.spellSaveDc.value])).toEqual([
      // The sheet's own ability keeps the sheet's numbers, set by hand or not.
      ['Wizard', 'int', 9, 14],
      ['Cleric', 'wis', 4, 12],
    ]);
    expect(out[0]!.spellAttack.overridden).toBe(true);
  });

  it('casts a spell with its class’s ability, or the sheet’s', () => {
    const two = sheetOf({
      classes: [
        { name: 'Wizard', level: 3, subclass: '', spellcastingAbility: 'int' },
        { name: 'Cleric', level: 2, subclass: '', spellcastingAbility: 'wis' },
      ],
    });
    expect(spellAbility(two, { class: 'cleric' })).toBe('wis');
    expect(spellAbility(two, { class: 'Wizard' })).toBe('int');
    expect(spellAbility(two, {})).toBe('int');
    // A class no row has any more falls back to the sheet's.
    expect(spellAbility(two, { class: 'Bard' })).toBe('int');
  });

  it('sets the rows’ abilities only once two classes cast', () => {
    const rows = [
      { name: 'Fighter', level: 3, subclass: '' },
      { name: 'Wizard', level: 1, subclass: '' },
    ];
    const of = (r: { name: string }) => (r.name === 'Wizard' ? ('int' as const) : null);
    expect(withClassAbilities(rows, of)).toBe(rows);
    const three = [...rows, { name: 'Cleric', level: 1, subclass: '' }];
    const out = withClassAbilities(three, (r) =>
      r.name === 'Cleric' ? 'wis' : r.name === 'Wizard' ? 'int' : null,
    );
    expect(out.map((r) => r.spellcastingAbility)).toEqual([undefined, 'int', 'wis']);
    // One set by hand stays.
    const kept = withClassAbilities(
      [{ ...three[1]!, spellcastingAbility: 'cha' as const }, three[2]!],
      () => 'wis',
    );
    expect(kept.map((r) => r.spellcastingAbility)).toEqual(['cha', 'wis']);
  });

  it('Level up into a second casting class names each class’s ability and the new spells’ class', () => {
    const build: CharacterBuild = {
      edition: '2024',
      class: { kind: 'class', key: 'wizard', name: 'Wizard' },
      classSkills: [],
      hitPoints: [6, 4, 4],
      improvements: [],
    } as unknown as CharacterBuild;
    const out = levelUpSheet({
      sheet: sheetOf({ classes: [{ name: 'Wizard', level: 3, subclass: '' }] }),
      build,
      cls: cleric,
      classRef: { kind: 'class', key: 'cleric', name: 'Cleric' },
      hitPoints: 7,
      definitions: { classes: [wizard, cleric, fighter] },
      spells: [{ ref: { kind: 'spell', key: 'guidance', name: 'Guidance' }, level: 0 }],
    });
    expect(out.sheet.classes.map((c) => [c.name, c.spellcastingAbility])).toEqual([
      ['Wizard', 'int'],
      ['Cleric', 'wis'],
    ]);
    // The sheet's own stays the first class's.
    expect(out.sheet.spellcastingAbility).toBe('int');
    expect(out.sheet.spells.map((s) => [s.name, s.class])).toEqual([['Guidance', 'Cleric']]);

    // A Fighter level beside one casting class changes nothing.
    const plain = levelUpSheet({
      sheet: sheetOf({ classes: [{ name: 'Wizard', level: 3, subclass: '' }] }),
      build,
      cls: fighter,
      classRef: { kind: 'class', key: 'fighter', name: 'Fighter' },
      hitPoints: 8,
      definitions: { classes: [wizard, cleric, fighter] },
    });
    expect(plain.sheet.classes.map((c) => c.spellcastingAbility)).toEqual([undefined, undefined]);
  });
});
