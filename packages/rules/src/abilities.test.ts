import { describe, expect, it } from 'vitest';
import { ABILITIES } from '@trifold/schema';
import {
  ABILITY_BY_NAME,
  ABILITY_NAMES,
  ABILITY_SHORT,
  abilitiesInText,
  abilityByName,
} from './abilities';

describe('ability names', () => {
  it('names every ability, in full and short, and finds each by its name', () => {
    for (const a of ABILITIES) {
      expect(ABILITY_BY_NAME[ABILITY_NAMES[a].toLowerCase()]).toBe(a);
      expect(ABILITY_NAMES[a].startsWith(ABILITY_SHORT[a])).toBe(true);
    }
    expect(Object.keys(ABILITY_BY_NAME)).toHaveLength(ABILITIES.length);
    expect(ABILITY_BY_NAME['luck']).toBeUndefined();
  });

  it('finds an ability by a word only when the word is its name', () => {
    expect(abilityByName('wisdom')).toBe('wis');
    for (const a of ABILITIES) expect(abilityByName(ABILITY_NAMES[a].toLowerCase())).toBe(a);
    for (const word of ['constructor', '__proto__', 'toString', 'luck', '', 'Wisdom']) {
      expect(abilityByName(word)).toBeUndefined();
    }
  });

  it('finds the abilities a text names, in the usual order, whatever their case', () => {
    expect(abilitiesInText('Increase your Dexterity or STRENGTH score by 1')).toEqual([
      'str',
      'dex',
    ]);
    expect(abilitiesInText('one ability score of your choice')).toEqual([]);
  });

  it('asks for a whole word only when told to', () => {
    expect(abilitiesInText('Wisdoms 13')).toEqual(['wis']);
    expect(abilitiesInText('Wisdoms 13', true)).toEqual([]);
    expect(abilitiesInText('Strength 13 or Dexterity 13', true)).toEqual(['str', 'dex']);
  });
});
