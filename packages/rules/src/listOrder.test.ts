import { describe, expect, it } from 'vitest';
import { moveOrdered, nextListOrder, sortByOrder } from './listOrder';

const item = (id: string, order: number, name = id) => ({ id, name, order });

describe('a list ordered by hand', () => {
  const list = [item('a', 0), item('b', 1), item('c', 2)];

  it('sorts by order, then name, then id', () => {
    expect(sortByOrder([item('c', 2), item('a', 0), item('b', 1)]).map((i) => i.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(sortByOrder([item('z', 1, 'same'), item('y', 1, 'same')]).map((i) => i.id)).toEqual([
      'y',
      'z',
    ]);
  });

  it('moves an item and returns only those whose order changed', () => {
    expect(moveOrdered(list, 'c', 0).map((i) => [i.id, i.order])).toEqual([
      ['c', 0],
      ['a', 1],
      ['b', 2],
    ]);
    expect(moveOrdered(list, 'a', 0)).toEqual([]);
    expect(moveOrdered(list, 'nope', 0)).toEqual([]);
    expect(moveOrdered(list, 'a', 99).map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('puts a new item last', () => {
    expect(nextListOrder(list)).toBe(3);
    expect(nextListOrder([])).toBe(0);
  });
});
