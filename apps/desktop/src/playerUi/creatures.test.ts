import { describe, expect, it } from 'vitest';
import type { CreatureView } from '@trifold/api';
import { creatureKey, orderMine } from './creatures';

const creature = (kind: CreatureView['kind'], id: string, companionOf?: string) =>
  ({ kind, id, name: id, ...(companionOf ? { companionOf } : {}) }) as unknown as CreatureView;

describe('creatureKey', () => {
  it('is the kind and the id', () => {
    expect(creatureKey({ kind: 'pc', id: 'p1' })).toBe('pc:p1');
    expect(creatureKey({ kind: 'summon', id: 't9' })).toBe('summon:t9');
  });
});

describe('orderMine', () => {
  it('puts each character first, followed by its companions', () => {
    const wolf = creature('summon', 't1', 'p1');
    const thora = creature('pc', 'p1');
    const mule = creature('npc', 'n1', 'p2');
    const brannoc = creature('pc', 'p2');
    const hawk = creature('summon', 't2', 'p1');
    expect(orderMine([wolf, thora, mule, brannoc, hawk])).toEqual([
      thora,
      wolf,
      hawk,
      brannoc,
      mule,
    ]);
  });

  it('keeps a companion whose character is not held, after the rest', () => {
    const stray = creature('summon', 't1', 'gone');
    const thora = creature('pc', 'p1');
    expect(orderMine([stray, thora])).toEqual([thora, stray]);
  });

  it('gives an empty list for no creatures', () => {
    expect(orderMine([])).toEqual([]);
  });
});
