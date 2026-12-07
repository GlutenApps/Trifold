import { describe, expect, it } from 'vitest';
import { Character, CHARACTER_SCHEMA_VERSION, TableNumbers } from '@trifold/schema';
import { blankCharacter, blankSheet, defaultTableNumbers } from './derive';

describe('a character with nothing filled in', () => {
  const at = '2026-01-02T03:04:05.000Z';

  it('has the default numbers, the 2024 rules and no sheet', () => {
    const made = blankCharacter({ id: 'c1', name: 'Mara', kind: 'external', at });
    expect(made).toEqual({
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      id: 'c1',
      name: 'Mara',
      kind: 'external',
      edition: '2024',
      numbers: {
        classText: '',
        level: 1,
        maxHp: 10,
        ac: 10,
        initiativeBonus: 0,
        speed: 30,
        passives: { perception: 10, insight: 10, investigation: 10 },
        saves: {},
      },
      notes: '',
      createdAt: at,
      updatedAt: at,
    });
    expect(Character.parse(made)).toEqual(made);
  });

  it('carries what is handed in, and no campaign when none is given', () => {
    const sheet = blankSheet();
    const campaign = { campaignId: 'camp', name: 'Greyford' } as Character['campaign'];
    const made = blankCharacter({
      id: 'c2',
      name: 'Oren',
      kind: 'trifold',
      at,
      edition: '2014',
      sheet,
      campaign,
      notes: 'Left-handed.',
    });
    expect(made.edition).toBe('2014');
    expect(made.sheet).toBe(sheet);
    expect(made.campaign).toBe(campaign);
    expect(made.notes).toBe('Left-handed.');
    const plain = blankCharacter({ id: 'c3', name: 'Oren', kind: 'trifold', at, campaign: null });
    expect('campaign' in plain).toBe(false);
    expect('sheet' in plain).toBe(false);
  });

  it('keeps its keys in the order a new character has always had', () => {
    const made = blankCharacter({
      id: 'c4',
      name: 'Oren',
      kind: 'trifold',
      at,
      sheet: blankSheet(),
      campaign: { campaignId: 'camp', name: 'Greyford' } as Character['campaign'],
    });
    expect(Object.keys(made)).toEqual([
      'schemaVersion',
      'id',
      'name',
      'kind',
      'edition',
      'numbers',
      'sheet',
      'campaign',
      'notes',
      'createdAt',
      'updatedAt',
    ]);
  });

  it('gives each character its own numbers', () => {
    expect(defaultTableNumbers()).not.toBe(defaultTableNumbers());
    expect(TableNumbers.parse(defaultTableNumbers())).toEqual(defaultTableNumbers());
  });
});
