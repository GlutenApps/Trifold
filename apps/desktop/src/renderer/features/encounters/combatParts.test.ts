import { describe, expect, it } from 'vitest';
import type { Combatant } from '@trifold/schema';
import type { SaveCallView } from '../../stores/combatStore';
import {
  affinity,
  chosenTargets,
  conditionDuration,
  hpClass,
  partTotals,
  saveCallShares,
  typedParts,
} from './combatParts';

function fighter(over: Partial<Combatant> = {}): Combatant {
  return {
    id: 'c1',
    name: 'Goblin 1',
    hp: { current: 7, max: 7, temp: 0 },
    dead: false,
    damageImmunities: [],
    damageResistances: [],
    damageVulnerabilities: [],
    ...over,
  } as Combatant;
}

describe('hpClass', () => {
  it('is bloodied at half HP or less, and dead over everything', () => {
    expect(hpClass(fighter())).toBe('hp');
    expect(hpClass(fighter({ hp: { current: 4, max: 8, temp: 0 } }))).toBe('hp bloodied');
    expect(hpClass(fighter({ hp: { current: 5, max: 8, temp: 0 } }))).toBe('hp');
    expect(hpClass(fighter({ hp: { current: 0, max: 0, temp: 0 } }))).toBe('hp');
    expect(hpClass(fighter({ dead: true }))).toBe('hp dead');
  });
});

describe('conditionDuration', () => {
  const base = { rounds: '1', saveAbility: 'con', saveDc: '13', turnOwnerId: 'active' };

  it('has none for no duration', () => {
    expect(conditionDuration({ ...base, kind: 'none' })).toBeUndefined();
  });

  it('counts at least one round', () => {
    expect(conditionDuration({ ...base, kind: 'rounds', rounds: '3' })).toEqual({
      kind: 'rounds',
      remaining: 3,
    });
    expect(conditionDuration({ ...base, kind: 'rounds', rounds: '' })).toEqual({
      kind: 'rounds',
      remaining: 1,
    });
    expect(conditionDuration({ ...base, kind: 'rounds', rounds: '-2' })).toEqual({
      kind: 'rounds',
      remaining: 1,
    });
  });

  it('keeps rounds and a save DC whole, as the fight file needs them', () => {
    expect(conditionDuration({ ...base, kind: 'rounds', rounds: '1.5' })).toEqual({
      kind: 'rounds',
      remaining: 1,
    });
    expect(conditionDuration({ ...base, kind: 'untilSave', saveDc: '13.7' })).toMatchObject({
      dc: 13,
    });
  });

  it('follows the turn owner for start and end of turn', () => {
    expect(conditionDuration({ ...base, kind: 'untilEndOfTurn' })).toEqual({
      kind: 'untilEndOfTurn',
      combatantId: 'active',
    });
    expect(conditionDuration({ ...base, kind: 'untilStartOfTurn' })).toEqual({
      kind: 'untilStartOfTurn',
      combatantId: 'active',
    });
  });

  it('takes a save DC of 10 when the box is not a number', () => {
    expect(conditionDuration({ ...base, kind: 'untilSave', saveAbility: 'wis' })).toEqual({
      kind: 'untilSave',
      ability: 'wis',
      dc: 13,
    });
    expect(conditionDuration({ ...base, kind: 'untilSave', saveDc: '' })).toEqual({
      kind: 'untilSave',
      ability: 'con',
      dc: 10,
    });
  });
});

describe('affinity', () => {
  it('names immunity before resistance before vulnerability', () => {
    const c = fighter({
      damageImmunities: ['poison'],
      damageResistances: ['fire'],
      damageVulnerabilities: ['cold'],
    });
    expect(affinity(c, ['fire', 'poison'])).toBe('immune');
    expect(affinity(c, ['cold', 'fire'])).toBe('resists');
    expect(affinity(c, ['cold'])).toBe('vulnerable');
    expect(affinity(c, ['acid'])).toBeNull();
    expect(affinity(c, [])).toBeNull();
  });
});

describe('saveCallShares', () => {
  const call: SaveCallView = {
    id: 's1',
    sourceId: 'src',
    sourceName: 'Dragon',
    featureName: 'Fire Breath',
    ability: 'dex',
    dc: 15,
    halfOnSuccess: true,
    creatures: [
      { id: 'a', name: 'A', total: 17, natural: 20, success: true },
      { id: 'b', name: 'B', total: 9, natural: 6, success: false },
    ],
    pcs: [{ id: 'p', name: 'Thora', bonus: 3 }],
  };

  it('gives half to a creature that saved and all to one that failed', () => {
    const { initial, notes } = saveCallShares(call);
    expect(initial).toEqual({ a: 'half', b: 'full' });
    expect(notes.a).toEqual({ text: '17 nat 20 ✓', title: 'Saved', success: true });
    expect(notes.b).toEqual({ text: '9 ✗', title: 'Failed', success: false });
    expect(notes.p).toEqual({ text: '+3', title: 'Ask the player to roll' });
  });

  it('gives none to a creature that saved when a save takes no damage', () => {
    expect(saveCallShares({ ...call, halfOnSuccess: false }).initial).toEqual({
      a: 'none',
      b: 'full',
    });
  });
});

describe('typedParts and partTotals', () => {
  it('reads a whole number above 0, with its type when one is chosen', () => {
    expect(typedParts('12', 'fire')).toEqual([{ amount: 12, type: 'fire' }]);
    expect(typedParts('7', '')).toEqual([{ amount: 7 }]);
    expect(typedParts('', 'fire')).toEqual([]);
    expect(typedParts('0', '')).toEqual([]);
    expect(typedParts('-3', '')).toEqual([]);
  });

  it('halves each part rounded down', () => {
    expect(
      partTotals([{ amount: 7, type: 'slashing' }, { amount: 5, type: 'fire' }, { amount: 3 }]),
    ).toEqual({ total: 15, halfTotal: 6, types: ['slashing', 'fire'] });
    expect(partTotals([])).toEqual({ total: 0, halfTotal: 0, types: [] });
  });
});

describe('chosenTargets', () => {
  const horde = fighter({
    id: 'h',
    horde: { size: 6, memberHp: 7 },
  } as Partial<Combatant>);

  it('keeps targets with a share, in order, and counts a horde caught in an area', () => {
    const targets = [fighter({ id: 'a' }), fighter({ id: 'b' }), horde];
    expect(chosenTargets(targets, { b: 'half', a: 'full', h: 'none' }, {})).toEqual([
      { id: 'a', share: 'full' },
      { id: 'b', share: 'half' },
    ]);
    expect(chosenTargets(targets, { h: 'full' }, { h: 3 })).toEqual([
      { id: 'h', share: 'full', caught: 3 },
    ]);
    expect(chosenTargets(targets, { h: 'full' }, { h: 1 })).toEqual([{ id: 'h', share: 'full' }]);
  });

  it('ignores caught members on a combatant that is not a horde', () => {
    expect(chosenTargets([fighter({ id: 'a' })], { a: 'full' }, { a: 4 })).toEqual([
      { id: 'a', share: 'full' },
    ]);
  });
});
