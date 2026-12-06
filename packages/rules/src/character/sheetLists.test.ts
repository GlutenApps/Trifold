import { describe, expect, it } from 'vitest';
import type { SheetItem } from '@trifold/schema';
import {
  holdItem,
  itemFromAdded,
  itemPlace,
  itemPlaces,
  MAX_ATTUNED,
  renameDropsLink,
  spellFromAdded,
} from './sheetLists';

const item = (id: string, name: string, place?: string): SheetItem => ({
  id,
  name,
  quantity: 1,
  ...(place === undefined ? {} : { place }),
});

describe('spellFromAdded', () => {
  it('links a picked record and prepares it', () => {
    expect(
      spellFromAdded('s1', { row: { key: 'fireball', displayName: 'Fireball', level: 3 } }),
    ).toEqual({
      id: 's1',
      name: 'Fireball',
      level: 3,
      prepared: true,
      ref: { kind: 'spell', key: 'fireball', name: 'Fireball' },
    });
  });

  it('keeps the level between 0 and 9, and a missing one is a cantrip', () => {
    const at = (level: number | null) =>
      spellFromAdded('s', { row: { key: 'light', displayName: 'Light', level } }).level;
    expect(at(null)).toBe(0);
    expect(at(-2)).toBe(0);
    expect(at(12)).toBe(9);
  });

  it('adds a typed name as written, with no link', () => {
    expect(spellFromAdded('s2', { name: 'Glimmer', level: 2 })).toEqual({
      id: 's2',
      name: 'Glimmer',
      level: 2,
      prepared: true,
    });
  });
});

describe('itemFromAdded', () => {
  it('links a picked record', () => {
    expect(itemFromAdded('i1', { row: { key: 'rope', displayName: 'Rope', level: null } })).toEqual(
      { id: 'i1', name: 'Rope', quantity: 1, ref: { kind: 'item', key: 'rope', name: 'Rope' } },
    );
  });

  it('adds a typed name as written, with no link', () => {
    expect(itemFromAdded('i2', { name: 'Lucky stone', level: 1 })).toEqual({
      id: 'i2',
      name: 'Lucky stone',
      quantity: 1,
    });
  });
});

describe('renameDropsLink', () => {
  const linked = { ref: { name: 'Chain Mail' } };
  it('keeps the link while the name is the record’s own, however it is written', () => {
    expect(renameDropsLink(linked, 'chain mail')).toBe(false);
    expect(renameDropsLink(linked, 'Chain  Mail')).toBe(false);
  });
  it('drops it for another name', () => {
    expect(renameDropsLink(linked, 'Old chain mail')).toBe(true);
  });
  it('has nothing to drop on a row with no link', () => {
    expect(renameDropsLink({}, 'Anything')).toBe(false);
  });
});

describe('item places', () => {
  const gear = [item('a', 'Rope', ' Mount '), item('b', 'Torch'), item('c', 'Tent', 'Cart')];

  it('lists on the character first, then each place by name', () => {
    expect(itemPlaces(gear, null).places).toEqual(['', 'Cart', 'Mount']);
  });

  it('offers the sheet’s places and then the usual ones, each once', () => {
    expect(itemPlaces(gear, null).suggestions).toEqual(['Cart', 'Mount', 'Backpack', 'Home']);
  });

  it('lists on the character only when asked or when something is kept there', () => {
    const away = [item('a', 'Rope', 'Mount')];
    expect(itemPlaces(away, null).places).toEqual(['Mount']);
    expect(itemPlaces(away, null, true).places).toEqual(['', 'Mount']);
    expect(itemPlaces([], null).places).toEqual([]);
    expect(itemPlaces([], null, true).places).toEqual(['']);
  });

  it('keeps the item being changed where it was when its editor opened', () => {
    const held = holdItem(gear[0]!);
    expect(held).toEqual({ id: 'a', place: 'Mount' });
    const moved = { ...gear[0]!, place: 'Ho' };
    expect(itemPlace(moved, held)).toBe('Mount');
    expect(itemPlace(moved, null)).toBe('Ho');
    expect(itemPlaces([moved, gear[1]!], held).places).toEqual(['', 'Mount']);
  });
});

describe('MAX_ATTUNED', () => {
  it('is three', () => {
    expect(MAX_ATTUNED).toBe(3);
  });
});
