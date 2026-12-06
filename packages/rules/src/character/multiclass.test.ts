import { describe, expect, it } from 'vitest';
import type { ClassOption } from './definitions';
import {
  classPrerequisite,
  multiclassSlotParts,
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

  it('tells the Pact Magic slots apart from the other classes’', () => {
    const wizard = cls('wizard', 'Intelligence', 'FULL');
    const paladin = cls('paladin', 'Strength and Charisma', 'HALF');
    const fighter = cls('fighter', 'Strength', 'NONE');
    const warlock = cls('warlock', 'Charisma', 'PACT');
    // Wizard 3 has [4, 2]; Warlock 3 adds two 2nd-level slots.
    const both = [
      { cls: wizard, level: 3 },
      { cls: warlock, level: 3 },
    ];
    for (const edition of ['2024', '2014'] as const) {
      expect(multiclassSlotParts(both, edition)).toEqual({
        slots: [4, 4],
        pact: { level: 2, count: 2 },
        other: true,
      });
      // Pact Magic alone, beside a class that casts nothing: every slot is its own.
      expect(
        multiclassSlotParts(
          [
            { cls: warlock, level: 1 },
            { cls: fighter, level: 4 },
          ],
          edition,
        ),
      ).toEqual({ slots: [1], pact: { level: 1, count: 1 }, other: false });
      // No Pact Magic class, or one with no levels yet.
      expect(
        multiclassSlotParts(
          [
            { cls: wizard, level: 3 },
            { cls: warlock, level: 0 },
          ],
          edition,
        ),
      ).toEqual({ slots: [4, 2], pact: null, other: true });
      expect(multiclassSlotParts([{ cls: fighter, level: 5 }], edition)).toEqual({
        slots: [],
        pact: null,
        other: false,
      });
    }
    // A Paladin 1 has two slots under the 2024 rules and none under the 2014 ones.
    const half = [
      { cls: paladin, level: 1 },
      { cls: warlock, level: 3 },
    ];
    expect(multiclassSlotParts(half, '2024')).toEqual({
      slots: [2, 2],
      pact: { level: 2, count: 2 },
      other: true,
    });
    expect(multiclassSlotParts(half, '2014')).toEqual({
      slots: [0, 2],
      pact: { level: 2, count: 2 },
      other: false,
    });
  });

  describe('a casting subclass’s own slot table', () => {
    const fighter = cls('fighter', 'Strength', 'NONE');
    const rogue = cls('rogue', 'Dexterity', 'NONE');
    const wizard = cls('wizard', 'Intelligence', 'FULL');
    const warlock = cls('warlock', 'Charisma', 'PACT');
    // A third caster's table from a book: nothing before 3rd level, then two 1st-level slots,
    // three from 4th and a 2nd-level pair from 7th.
    const third = (level: number) => (level < 3 ? [] : level < 4 ? [2] : level < 7 ? [3] : [4, 2]);

    it('is the character’s slots when it is the only casting class', () => {
      expect(multiclassSlots([{ cls: fighter, level: 3, subclassSlots: third }], '2024')).toEqual([
        2,
      ]);
      expect(multiclassSlots([{ cls: fighter, level: 7, subclassSlots: third }], '2014')).toEqual([
        4, 2,
      ]);
      // Beside a class that casts nothing, it is still the only one.
      expect(
        multiclassSlots(
          [
            { cls: fighter, level: 4, subclassSlots: third },
            { cls: rogue, level: 5 },
          ],
          '2024',
        ),
      ).toEqual([3]);
      // Before the subclass casts, its table gives none.
      expect(multiclassSlots([{ cls: fighter, level: 2, subclassSlots: third }], '2024')).toEqual(
        [],
      );
    });

    it('stands in for the class’s own table, for a class that has one', () => {
      // A Wizard 5 alone has [4, 3, 2]; with a subclass table, that table's slots.
      expect(multiclassSlots([{ cls: wizard, level: 5 }], '2024')).toEqual([4, 3, 2]);
      expect(multiclassSlots([{ cls: wizard, level: 5, subclassSlots: third }], '2024')).toEqual([
        3,
      ]);
    });

    it('adds nothing beside a full or half caster: only they count', () => {
      // Wizard 3 / Fighter 7 with the table: the Wizard's three levels on the multiclass table,
      // and the Fighter's [4, 2] are not added.
      expect(
        multiclassSlots(
          [
            { cls: wizard, level: 3 },
            { cls: fighter, level: 7, subclassSlots: third },
          ],
          '2024',
        ),
      ).toEqual([4, 2]);
      // The same beside a half caster: Paladin 4 counts as two levels, [3].
      expect(
        multiclassSlots(
          [
            { cls: cls('paladin', 'Strength and Charisma', 'HALF'), level: 4 },
            { cls: fighter, level: 7, subclassSlots: third },
          ],
          '2024',
        ),
      ).toEqual([3]);
    });

    it('gives several classes that cast only through their own tables the larger at each level', () => {
      // A second table from a book: one 1st-level slot, and three 2nd-level ones from 3rd level.
      const other = (level: number) => (level < 3 ? [1] : [1, 3]);
      for (const edition of ['2024', '2014'] as const) {
        // Fighter 7 alone has [4, 2] and Rogue 3 alone [2]: never fewer than either.
        expect(
          multiclassSlots(
            [
              { cls: fighter, level: 7, subclassSlots: third },
              { cls: rogue, level: 3, subclassSlots: third },
            ],
            edition,
          ),
        ).toEqual([4, 2]);
        // [4, 2] and [1, 3]: the larger at each slot level, not their sum.
        expect(
          multiclassSlots(
            [
              { cls: fighter, level: 7, subclassSlots: third },
              { cls: rogue, level: 3, subclassSlots: other },
            ],
            edition,
          ),
        ).toEqual([4, 3]);
        // A class with a slot table of its own counts the same way as a subclass's.
        expect(
          multiclassSlots(
            [
              { cls: { ...cls('lamplighter', ''), slots: other }, level: 2 },
              { cls: rogue, level: 3, subclassSlots: third },
            ],
            edition,
          ),
        ).toEqual([2]);
        // One of them not casting yet gives nothing, and takes nothing away.
        expect(
          multiclassSlots(
            [
              { cls: fighter, level: 2, subclassSlots: third },
              { cls: rogue, level: 3, subclassSlots: other },
            ],
            edition,
          ),
        ).toEqual([1, 3]);
      }
      // Pact Magic's slots are still added on top, and told apart.
      expect(
        multiclassSlotParts(
          [
            { cls: fighter, level: 7, subclassSlots: third },
            { cls: rogue, level: 3, subclassSlots: other },
            { cls: warlock, level: 3 },
          ],
          '2024',
        ),
      ).toEqual({ slots: [4, 5], pact: { level: 2, count: 2 }, other: true });
    });

    it('is not read for a class with no levels, and replaces Pact Magic’s table on a Warlock', () => {
      expect(
        multiclassSlots(
          [
            { cls: wizard, level: 1 },
            { cls: fighter, level: 0, subclassSlots: third },
          ],
          '2024',
        ),
      ).toEqual([2]);
      // Warlock 3 has two 2nd-level pact slots, [0, 2]; with a subclass table, that table's.
      expect(
        multiclassSlots(
          [
            { cls: wizard, level: 1 },
            { cls: warlock, level: 3, subclassSlots: third },
          ],
          '2024',
        ),
      ).toEqual([4]);
    });
  });
});
