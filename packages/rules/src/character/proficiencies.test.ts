import { describe, expect, it } from 'vitest';
import { formatProficiencies, parseProficiencies } from './proficiencies';

describe('other proficiencies and languages', () => {
  it('reads groups from sentences, whichever way the sheet wrote them', () => {
    expect(
      parseProficiencies(
        "Armor: light, medium, heavy, shields. Weapons: simple, martial. Tools: calligrapher's supplies. Languages: Common, Dwarvish.",
      ),
    ).toEqual({
      Armor: ['light', 'medium', 'heavy', 'shields'],
      Weapons: ['simple', 'martial'],
      Tools: ["calligrapher's supplies"],
      Languages: ['Common', 'Dwarvish'],
      Other: [],
    });
    // A PDF writes one group a line, and may spell it Armour.
    expect(parseProficiencies('Armour: Light, Shields\nLanguages: Common; Elvish')).toMatchObject({
      Armor: ['Light', 'Shields'],
      Languages: ['Common', 'Elvish'],
    });
  });

  it('keeps sentences it cannot place under Other, whole', () => {
    expect(parseProficiencies('Vehicles (water). Gaming set: dice').Other).toEqual([
      'Vehicles (water)',
      'Gaming set: dice',
    ]);
  });

  it('writes the groups back in order, Other last', () => {
    const p = parseProficiencies('Languages: Common. Armor: light. Gaming set: dice');
    p.Languages.push('Dwarvish');
    expect(formatProficiencies(p)).toBe(
      'Armor: light. Languages: Common, Dwarvish. Gaming set: dice.',
    );
    expect(formatProficiencies(parseProficiencies(''))).toBe('');
  });
});
