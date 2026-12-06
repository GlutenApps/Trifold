import { describe, expect, it } from 'vitest';
import type { ClassOption } from './definitions';
import {
  classPrerequisite,
  multiclassSlots,
  multiclassUnmet,
  prerequisitesFromRule,
} from './multiclass';

const cls = (
  key: string,
  primaryAbility: string,
  casterType: ClassOption['casterType'] = 'NONE',
) => ({
  key,
  name: key[0]!.toUpperCase() + key.slice(1),
  primaryAbility,
  casterType,
  column: (name: string, level: number) =>
    // A warlock's table: one slot at 1st level, two of 2nd level from 3rd.
    name === 'Spell Slots'
      ? level >= 2
        ? '2'
        : '1'
      : name === 'Slot Level'
        ? level >= 3
          ? '2nd'
          : '1st'
        : '',
});

const scores = (o: Partial<Record<'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha', number>>) => ({
  str: 10,
  dex: 10,
  con: 10,
  int: 10,
  wis: 10,
  cha: 10,
  ...o,
});

/** The SRD 5.1's prerequisites table, as the snapshot's rule text writes it. */
const RULE = [
  'To qualify for a new class, you must meet the ability score prerequisites.',
  '',
  '| Class     | Ability Score Minimum       |',
  '|-----------|-----------------------------|',
  '| Fighter   | Strength 13 or Dexterity 13 |',
  '| Monk      | Dexterity 13 and Wisdom 13  |',
  '| Wizard    | Intelligence 13             |',
].join('\n');

describe('multiclassing (ADR 0085 item 6)', () => {
  it('reads a prerequisite from the class’s primary ability, or the 2014 table', () => {
    expect(classPrerequisite(cls('fighter', 'Strength or Dexterity'))).toEqual({
      abilities: ['str', 'dex'],
      any: true,
    });
    expect(classPrerequisite(cls('monk', 'Dexterity and Wisdom'))).toEqual({
      abilities: ['dex', 'wis'],
      any: false,
    });
    const table = prerequisitesFromRule(RULE);
    expect([...table.keys()]).toEqual(['fighter', 'monk', 'wizard']);
    expect(classPrerequisite(cls('wizard', ''), table)).toEqual({ abilities: ['int'], any: false });
    expect(classPrerequisite(cls('lamplighter', ''))).toBeNull();
  });

  it('names what a character lacks, for the new class and its current ones', () => {
    const fighter = cls('fighter', 'Strength or Dexterity');
    const wizard = cls('wizard', 'Intelligence');
    expect(multiclassUnmet(wizard, [fighter], scores({ dex: 14, int: 13 }))).toEqual([]);
    expect(multiclassUnmet(wizard, [fighter], scores({ str: 12, int: 9 }))).toEqual([
      'Wizard: Intelligence 13',
      'Fighter: Strength 13 or Dexterity 13',
    ]);
    // A class whose prerequisite is unknown is not held against the character.
    expect(multiclassUnmet(cls('lamplighter', ''), [], scores({}))).toEqual([]);
  });

  it('uses one casting class’s own table, and the multiclass table for several', () => {
    const wizard = cls('wizard', 'Intelligence', 'FULL');
    const paladin = cls('paladin', 'Strength and Charisma', 'HALF');
    const fighter = cls('fighter', 'Strength', 'NONE');
    // Fighter 5 / Wizard 1: the Wizard's own 1st level.
    expect(
      multiclassSlots(
        [
          { cls: fighter, level: 5 },
          { cls: wizard, level: 1 },
        ],
        '2024',
      ),
    ).toEqual([2]);
    // Wizard 3 / Paladin 3: 3 + 2 (rounded up) in 2024, 3 + 1 in 2014.
    const both = [
      { cls: wizard, level: 3 },
      { cls: paladin, level: 3 },
    ];
    expect(multiclassSlots(both, '2024')).toEqual([4, 3, 2]);
    expect(multiclassSlots(both, '2014')).toEqual([4, 3]);
  });

  it('adds Pact Magic’s slots on top, at their own level', () => {
    const wizard = cls('wizard', 'Intelligence', 'FULL');
    const warlock = cls('warlock', 'Charisma', 'PACT');
    expect(
      multiclassSlots(
        [
          { cls: wizard, level: 1 },
          { cls: warlock, level: 3 },
        ],
        '2024',
      ),
    ).toEqual([2, 2]);
  });
});
