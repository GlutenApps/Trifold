import { describe, expect, it } from 'vitest';
import type { Sheet } from '@trifold/schema';
import { applyUses, srdSubclassUses, srdUses } from './srdUses';

const abilities = (cha: number): Sheet['abilities'] => ({
  str: 10,
  dex: 10,
  con: 10,
  int: 10,
  wis: 10,
  cha,
});

/** A class table as the 2024 snapshot writes it: one value per level, '—' for none. */
const table: Record<string, string[]> = {
  Rages: ['2', '2', '3', '3', '3', '4'],
  'Second Wind': ['2', '2', '2', '3'],
  'Focus Points': ['—', '2', '3'],
};
const column = (name: string, level: number) => table[name]?.[level - 1] ?? '';

describe('the SRD classes’ limited uses (ADR 0085)', () => {
  it('reads the 2024 class table where it has the column', () => {
    expect(srdUses('barbarian', '2024', column)!(3)).toEqual([
      { name: 'Rage', max: 3, reset: 'long' },
    ]);
    expect(srdUses('monk', '2024', column)!(1)).toEqual([]);
    expect(srdUses('monk', '2024', column)!(2)).toEqual([
      { name: "Monk's Focus", max: 2, reset: 'short' },
      { name: 'Uncanny Metabolism', max: 1, reset: 'long' },
    ]);
  });

  it('counts by level where the table has no column', () => {
    const fighter = srdUses('fighter', '2024', column)!;
    expect(fighter(1)).toEqual([{ name: 'Second Wind', max: 2, reset: 'long' }]);
    expect(fighter(2).map((u) => [u.name, u.max])).toEqual([
      ['Second Wind', 2],
      ['Action Surge', 1],
    ]);
    expect(srdUses('druid', '2024', column)!(6)).toEqual([
      { name: 'Wild Shape', max: 3, reset: 'long' },
    ]);
  });

  it('follows an ability, and a later rest, where the rules say so', () => {
    const bard = srdUses('bard', '2024', column)!;
    expect(bard(1, abilities(16))).toEqual([{ name: 'Bardic Inspiration', max: 3, reset: 'long' }]);
    expect(bard(5, abilities(8))).toEqual([{ name: 'Bardic Inspiration', max: 1, reset: 'short' }]);
    expect(srdUses('paladin', '2014', column)!(1, abilities(14))).toEqual([
      { name: 'Divine Sense', max: 3, reset: 'long' },
    ]);
  });

  it('has the 2014 rules of their own, and nothing for a class it does not know', () => {
    expect(srdUses('barbarian', '2014', column)!(6)).toEqual([
      { name: 'Rage', max: 4, reset: 'long' },
    ]);
    // Unlimited rages at 20th level: no pips.
    expect(srdUses('barbarian', '2014', column)!(20)).toEqual([]);
    expect(srdUses('monk', '2014', column)!(5)).toEqual([{ name: 'Ki', max: 5, reset: 'short' }]);
    expect(srdUses('lamplighter', '2024', column)).toBeUndefined();
  });

  it('sets a feature’s uses by name, keeping those spent', () => {
    const features: Sheet['features'] = [
      {
        id: 'f1',
        name: 'Rage',
        from: 'Barbarian 1',
        text: '',
        uses: { max: 2, used: 2, reset: 'long' },
      },
      { id: 'f2', name: 'Unarmored Defense', from: 'Barbarian 1', text: '' },
    ];
    applyUses(features, [{ name: 'Rage', max: 3, reset: 'long' }]);
    expect(features[0]!.uses).toEqual({ max: 3, used: 2, reset: 'long' });
    expect(features[1]!.uses).toBeUndefined();
  });
});

describe('the SRD subclasses’ limited uses (ADR 0085)', () => {
  const wis = (score: number): Sheet['abilities'] => ({ ...abilities(10), wis: score });

  it('counts uses by an ability, or once, each with its rest', () => {
    expect(srdSubclassUses('warrior of the open hand', '2024')!(6, wis(16))).toEqual([
      { name: 'Wholeness of Body', max: 3, reset: 'long' },
    ]);
    // At least once, whatever the modifier.
    expect(srdSubclassUses('warrior of the open hand', '2024')!(6, wis(8))[0]!.max).toBe(1);
    expect(srdSubclassUses('the fiend', '2014')!(6)).toEqual([
      { name: "Dark One's Own Luck", max: 1, reset: 'short' },
      { name: 'Hurl Through Hell', max: 1, reset: 'long' },
    ]);
    expect(srdSubclassUses('life domain', '2024')).toBeUndefined();
  });

  it('gives pips only to the features the sheet has', () => {
    const features: Sheet['features'] = [
      { id: 'a', name: "Dark One's Own Luck", from: 'Fiend Patron 6', text: '' },
    ];
    applyUses(features, srdSubclassUses('fiend patron', '2024')!(6, abilities(18)));
    expect(features).toEqual([
      {
        id: 'a',
        name: "Dark One's Own Luck",
        from: 'Fiend Patron 6',
        text: '',
        uses: { max: 4, used: 0, reset: 'long' },
      },
    ]);
  });
});
