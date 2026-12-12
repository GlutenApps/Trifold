import { describe, expect, it } from 'vitest';
import type { ItemRecord } from '@trifold/schema';
import {
  equipmentTextStyle,
  equipmentToSheet,
  findItem,
  itemArmor,
  weaponProperties,
  readEquipmentText,
} from './equipment';

const optionItems = (text: string) => readEquipmentText(text, '2024');

const item = (name: string, data: Record<string, unknown>) =>
  ({
    schemaVersion: 1,
    id: name,
    kind: 'item',
    key: name.toLowerCase(),
    name,
    displayName: name,
    sourceId: 'srd-2024',
    edition: '2024',
    tags: [],
    data: {
      magic: false,
      properties: [],
      stealthDisadvantage: false,
      text: '',
      rolls: [],
      modifiers: [],
      extra: {},
      ...data,
    },
  }) as unknown as ItemRecord;

/** SRD items as the snapshot holds them. */
const items = new Map(
  [
    item('Chain Mail', { typeCode: 'HA', ac: 16 }),
    item('Leather Armor', { typeCode: 'LA', ac: 11 }),
    item('Shield', { typeCode: 'HA', ac: 2 }),
    item('Greatsword', { typeCode: 'M', dmg1: '2d6', dmgType: 'S', properties: ['H', '2H'] }),
    item('Longbow', { typeCode: 'R', dmg1: '1d8', dmgType: 'P', properties: ['A', '2H'] }),
    item('Dagger', { typeCode: 'M', dmg1: '1d4', dmgType: 'P', properties: ['F', 'L', 'T'] }),
    item('Javelin', { typeCode: 'M', dmg1: '1d6', dmgType: 'P', properties: ['T'] }),
    item("Dungeoneer's Pack", { typeCode: 'G' }),
  ].map((r) => [r.displayName.toLowerCase(), r]),
);
const abilities = { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 8 };

describe('starting equipment (docs/BUILDER.md)', () => {
  it('reads an option into items and gold', () => {
    expect(
      optionItems("A: Chain Mail, Greatsword, 8 Javelins, Dungeoneer's Pack, and 4 GP"),
    ).toEqual({
      items: [
        { name: 'Chain Mail', quantity: 1 },
        { name: 'Greatsword', quantity: 1 },
        { name: 'Javelins', quantity: 8 },
        { name: "Dungeoneer's Pack", quantity: 1 },
      ],
      gp: 4,
    });
    expect(optionItems('B: 75 GP')).toEqual({ items: [], gp: 75 });
    // A comma inside brackets is part of the item.
    expect(optionItems('A: Book (prayers, hymns), Robe, 8 GP').items.map((i) => i.name)).toEqual([
      'Book (prayers, hymns)',
      'Robe',
    ]);
  });

  it('tells a 2024 lettered option from SRD 5.1 prose, and reads each its own way', () => {
    expect(equipmentTextStyle('A: Book (prayers), Robe, 8 GP')).toBe('2024');
    expect(equipmentTextStyle('a holy symbol, a prayer book, and 15 gp')).toBe('2014');
    // A 2024 option counts in digits and keeps the names as written…
    expect(readEquipmentText('A: two Daggers, 8 GP', '2024')).toEqual({
      items: [{ name: 'two Daggers', quantity: 1 }],
      gp: 8,
    });
    // …SRD 5.1 prose counts in words too, capitalises, and finds gold in a pouch.
    expect(readEquipmentText('two daggers and a pouch containing 10 gp', '2014')).toEqual({
      items: [{ name: 'Daggers', quantity: 2 }],
      gp: 10,
    });
  });

  it('finds an item by its plural or bracketed name', () => {
    expect(findItem('Javelins', items)?.displayName).toBe('Javelin');
    expect(findItem('Daggers', items)?.displayName).toBe('Dagger');
    expect(findItem('Chain Mail', items)?.displayName).toBe('Chain Mail');
    expect(findItem('Holy Symbol', items)).toBeUndefined();
  });

  it('sets armour and a shield, links items, and makes attacks of weapons', () => {
    const out = equipmentToSheet(
      [
        { name: 'Chain Mail', quantity: 1 },
        { name: 'Shield', quantity: 1 },
        { name: 'Greatsword', quantity: 1 },
        { name: 'Longbow', quantity: 1 },
        { name: 'Daggers', quantity: 2 },
        { name: 'Holy Symbol', quantity: 1 },
      ],
      items,
      abilities,
    );
    expect(out.armor).toEqual({ kind: 'heavy', base: 16, shield: true, bonus: 0 });
    expect(
      out.equipment.map((e) => `${e.quantity} ${e.name}${e.ref ? '' : ' (no record)'}`),
    ).toEqual([
      '1 Chain Mail',
      '1 Shield',
      '1 Greatsword',
      '1 Longbow',
      '2 Dagger',
      '1 Holy Symbol (no record)',
    ]);
    expect(out.attacks.map((a) => [a.name, a.ability, a.damage])).toEqual([
      ['Greatsword', 'str', '2d6+3 slashing'],
      ['Longbow', 'dex', '1d8+2 piercing'],
      // Finesse takes the better of the two: Strength here.
      ['Dagger', 'str', '1d4+3 piercing'],
    ]);
  });

  it('wears the first body armour and shield, and knows what each adds to AC', () => {
    const out = equipmentToSheet(
      [
        { name: 'Chain Mail', quantity: 1 },
        { name: 'Leather Armor', quantity: 1 },
        { name: 'Shield', quantity: 1 },
        { name: 'Dagger', quantity: 1 },
      ],
      items,
      abilities,
    );
    expect(out.equipment.map((e) => [e.name, e.equipped, e.armor])).toEqual([
      ['Chain Mail', true, { kind: 'heavy', base: 16 }],
      ['Leather Armor', false, { kind: 'light', base: 11 }],
      ['Shield', true, { kind: 'shield', base: 2 }],
      ['Dagger', undefined, undefined],
    ]);
  });

  it('reads armour from a record: body armour by type, a shield by type or name', () => {
    expect(itemArmor('Breastplate', { typeCode: 'MA', ac: 14 })).toEqual({
      kind: 'medium',
      base: 14,
    });
    expect(itemArmor('Shield', { typeCode: 'S' })).toEqual({ kind: 'shield', base: 2 });
    expect(itemArmor('Shield +1', { typeCode: 'HA', ac: 3 })).toEqual({ kind: 'shield', base: 3 });
    expect(itemArmor('Rope', { typeCode: 'G' })).toBeUndefined();
  });

  it('leaves the armour alone without body armour or a shield', () => {
    expect(equipmentToSheet([{ name: 'Dagger', quantity: 1 }], items, abilities).armor).toBeNull();
    expect(
      equipmentToSheet([{ name: 'Leather Armor', quantity: 1 }], items, { ...abilities, dex: 18 })
        .armor,
    ).toEqual({ kind: 'light', base: 11, shield: false, bonus: 0 });
  });
});

describe('a weapon’s properties on its attack (CHARACTER-SHEET.md item 12)', () => {
  it('names each property, with the versatile damage and the range where they go', () => {
    expect(weaponProperties({ properties: ['V', 'M'], dmg2: '1d10' })).toEqual([
      'Versatile (1d10)',
    ]);
    expect(weaponProperties({ properties: ['F', 'L', 'T'], range: 'Range 20/60' })).toEqual([
      'Finesse',
      'Light',
      'Thrown (20/60)',
    ]);
    expect(
      weaponProperties({ properties: ['A', 'H', '2H', 'M'], range: 'Range 150/600; Arrow' }),
    ).toEqual(['Ammunition (150/600)', 'Heavy', 'Two-Handed']);
    // No range written, and a code nobody knows.
    expect(weaponProperties({ properties: ['T', 'LD', 'X'] })).toEqual(['Thrown', 'Loading']);
  });
});
