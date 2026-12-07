import { describe, expect, it } from 'vitest';
import {
  campaignOptions,
  characterFilterIsOn,
  livingFirst,
  matchesCharacterFilter,
  NO_CAMPAIGN,
  NO_CHARACTER_FILTER,
  pickableCharacters,
  pickLabel,
  type FilterableCharacter,
} from './characterFilter';

const greyford = { campaignId: 'g1', name: 'Greyford' };
const marsh = { campaignId: 'm1', name: 'Marsh' };
const ash: FilterableCharacter = { id: 'a', name: 'Ash', campaign: greyford };
const bree: FilterableCharacter = { id: 'b', name: 'Bree', campaign: marsh, dead: true };
const cole: FilterableCharacter = { id: 'c', name: 'Cole', archived: true };
const dara: FilterableCharacter = { id: 'd', name: 'Dara', campaign: greyford };

describe('the Characters page filter (ADR 0091)', () => {
  it('offers each campaign named, by name, marked when the Library no longer has it, then No campaign', () => {
    expect(campaignOptions([ash, bree, cole, dara], new Set(['g1']))).toEqual([
      { value: 'g1', name: 'Greyford', count: 2, missing: false },
      { value: 'm1', name: 'Marsh', count: 1, missing: true },
      { value: NO_CAMPAIGN, name: '', count: 1, missing: false },
    ]);
    expect(campaignOptions([ash], new Set(['g1']))).toEqual([
      { value: 'g1', name: 'Greyford', count: 1, missing: false },
    ]);
  });

  it('matches by campaign, by name, and hides the archived unless asked', () => {
    const all = [ash, bree, cole, dara];
    const shown = (f: Partial<typeof NO_CHARACTER_FILTER>) =>
      all
        .filter((c) => matchesCharacterFilter(c, { ...NO_CHARACTER_FILTER, ...f }))
        .map((c) => c.id);
    expect(shown({})).toEqual(['a', 'b', 'd']);
    expect(shown({ showArchived: true })).toEqual(['a', 'b', 'c', 'd']);
    expect(shown({ campaign: 'g1' })).toEqual(['a', 'd']);
    expect(shown({ campaign: NO_CAMPAIGN, showArchived: true })).toEqual(['c']);
    expect(shown({ text: ' da ' })).toEqual(['d']);
    expect(characterFilterIsOn(NO_CHARACTER_FILTER)).toBe(false);
    expect(characterFilterIsOn({ ...NO_CHARACTER_FILTER, showArchived: true })).toBe(false);
    expect(characterFilterIsOn({ ...NO_CHARACTER_FILTER, campaign: NO_CAMPAIGN })).toBe(true);
  });

  it('puts the dead after the living, and pick lists leave out the archived', () => {
    expect(livingFirst([bree, ash, dara]).map((c) => c.id)).toEqual(['a', 'd', 'b']);
    expect(pickableCharacters([bree, cole, ash]).map((c) => c.id)).toEqual(['a', 'b']);
    expect(pickLabel(bree)).toBe('Bree (dead)');
    expect(pickLabel(ash)).toBe('Ash');
  });
});
