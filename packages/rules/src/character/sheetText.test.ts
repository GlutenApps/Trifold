import { describe, expect, it } from 'vitest';
import { Sheet, SpellData } from '@trifold/schema';
import {
  armourText,
  castingTime,
  coinsText,
  damageDice,
  damageKind,
  defenceLines,
  distancesText,
  spellFactsOf,
} from './sheetText';

describe('a damage line', () => {
  it('gives its dice, without spaces', () => {
    expect(damageDice('1d8+3 slashing')).toBe('1d8+3');
    expect(damageDice('2d6 + 2 fire')).toBe('2d6+2');
    expect(damageDice('special')).toBeNull();
  });

  it('gives what it says beside the dice, and nothing without dice', () => {
    expect(damageKind('1d8+3 slashing')).toBe('slashing');
    expect(damageKind('2d6 + 2 fire')).toBe('fire');
    expect(damageKind('d4')).toBe('');
    expect(damageKind('special')).toBe('');
    // Only the first dice are taken out.
    expect(damageKind('1d8 piercing plus 1d6 fire')).toBe('piercing plus 1d6 fire');
  });
});

describe('castingTime', () => {
  it('reads both SRDs the same way', () => {
    expect(castingTime('1 action')).toEqual({ time: 'Action' });
    expect(castingTime('Action')).toEqual({ time: 'Action' });
    expect(castingTime('1 bonus action')).toEqual({ time: 'Bonus action' });
    expect(castingTime('Bonus-action')).toEqual({ time: 'Bonus action' });
    expect(castingTime('Bonus Action')).toEqual({ time: 'Bonus action' });
  });

  it("moves a reaction's trigger out of the row", () => {
    expect(castingTime('1 reaction, which you take when you are hit by an attack roll')).toEqual({
      time: 'Reaction',
      when: 'which you take when you are hit by an attack roll',
    });
  });

  it('keeps other times as written', () => {
    expect(castingTime('1 minute')).toEqual({ time: '1 minute' });
    expect(castingTime(' 10 minutes ')).toEqual({ time: '10 minutes' });
  });
});

describe('spellFactsOf', () => {
  const spell = (over: Partial<SpellData>) =>
    SpellData.parse({
      level: 1,
      school: 'EN',
      ritual: false,
      time: '1 action',
      range: ' 30 feet ',
      components: 'V, S',
      duration: 'Concentration, up to 1 minute',
      classes: ['Cleric'],
      text: 'Up to three creatures add a d4.',
      ...over,
    });

  it('reads concentration, ritual, time and range from the record', () => {
    expect(spellFactsOf(spell({}))).toEqual({
      concentration: true,
      ritual: false,
      time: 'Action',
      range: '30 feet',
      rolls: [],
      upcasts: false,
    });
    expect(spellFactsOf(spell({ duration: 'Instantaneous', ritual: true }))).toMatchObject({
      concentration: false,
      ritual: true,
    });
    // Concentration is read from where the duration starts, not from anywhere in it.
    expect(spellFactsOf(spell({ duration: '1 hour (no concentration)' })).concentration).toBe(
      false,
    );
  });

  it('keeps a reaction’s trigger and says when a higher slot does more', () => {
    const facts = spellFactsOf(
      spell({
        time: '1 reaction, which you take when you fall',
        rolls: [
          { description: 'Healing', dice: '1d8', level: 1 },
          { description: 'Healing', dice: '2d8', level: 2 },
        ],
      }),
    );
    expect(facts.time).toBe('Reaction');
    expect(facts.when).toBe('which you take when you fall');
    expect(facts.rolls).toHaveLength(2);
    expect(facts.upcasts).toBe(true);
  });
});

describe('armourText', () => {
  it('names worn items, the setting’s armour, a shield and a bonus', () => {
    expect(armourText(undefined)).toBeUndefined();
    expect(armourText(Sheet.parse({}))).toBe('No armour');
    expect(
      armourText(Sheet.parse({ armor: { kind: 'medium', base: 14, shield: true, bonus: 1 } })),
    ).toBe('Medium armour, base 14, shield (+2), +1');
    expect(
      armourText(
        Sheet.parse({
          equipment: [
            {
              id: 'i1',
              name: 'Chain Mail',
              quantity: 1,
              equipped: true,
              armor: { kind: 'heavy', base: 16 },
            },
            {
              id: 'i2',
              name: 'Shield',
              quantity: 1,
              equipped: true,
              armor: { kind: 'shield', base: 2 },
            },
          ],
        }),
      ),
    ).toBe('Chain Mail (heavy, base 16), Shield (+2)');
  });
});

describe('coinsText', () => {
  it('lists the coins a sheet has, largest first', () => {
    expect(coinsText({ gp: 0 })).toBe('');
    expect(coinsText({ gp: 47 })).toBe('47 GP');
    expect(coinsText({ gp: 47, coins: { pp: 5, ep: 0, sp: 12, cp: 0 } })).toBe(
      '5 PP · 47 GP · 12 SP',
    );
    expect(coinsText({ gp: 0, coins: { pp: 0, ep: 3, sp: 0, cp: 9 } })).toBe('3 EP · 9 CP');
  });
});

describe('distancesText and defenceLines', () => {
  it('lists the distances set', () => {
    expect(distancesText(undefined)).toBe('');
    expect(distancesText({ fly: 30, swim: 0, climb: 20 })).toBe('fly 30 ft, climb 20 ft');
  });

  it('gives a line for each defence, sense and speed the sheet has', () => {
    expect(defenceLines({})).toEqual([]);
    expect(
      defenceLines({
        defenses: {
          resist: ['fire', 'cold'],
          immune: [],
          vulnerable: [],
          conditionImmune: ['charmed'],
        },
        senses: { darkvision: 60 },
        speeds: { swim: 30 },
      }),
    ).toEqual([
      { label: 'Resistant', value: 'fire, cold' },
      { label: 'Condition immunities', value: 'charmed' },
      { label: 'Senses', value: 'darkvision 60 ft' },
      { label: 'Other speeds', value: 'swim 30 ft' },
    ]);
  });
});
