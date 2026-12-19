import { describe, expect, it } from 'vitest';
import {
  RECORD_SCHEMA_VERSION,
  type CompendiumRecord,
  type Message,
  type MessageItem,
  type Sheet,
} from '@trifold/schema';
import { blankSheet } from '../character/derive';
import {
  handoffKeysOf,
  handoffsDue,
  itemOnOffer,
  itemLine,
  itemQuantity,
  itemStateText,
  messageItemByName,
  messageItemFromRecord,
  messageItemFromSheet,
  offersTooLarge,
  returnProblem,
  sheetAfterHandoff,
  sheetWithItem,
  sheetWithoutItem,
  takeProblem,
  withItemReturned,
  withItemTaken,
} from './items';
import { messageSummary } from './talk';

const shield = {
  schemaVersion: RECORD_SCHEMA_VERSION,
  id: 'srd:shield',
  key: 'shield',
  name: 'Shield',
  displayName: 'Shield',
  sourceId: 'srd',
  edition: '2024',
  tags: [],
  basedOn: { recordId: 'x', sourceId: 'y' },
  kind: 'item',
  data: {
    typeCode: 'S',
    magic: false,
    ac: 2,
    requiresAttunement: false,
    stealthDisadvantage: false,
    properties: [],
    text: 'A shield.',
    rolls: [],
    modifiers: [],
    contents: [],
    extra: {},
  },
} satisfies CompendiumRecord;

const given = (item: MessageItem, from = 'gm', id = '01'): Message => ({
  id,
  at: '2026-12-13T10:00:00.000Z',
  from,
  attachment: item,
});

const sheet = (equipment: Sheet['equipment']): Sheet => ({ ...blankSheet(), equipment });

describe('items given in messages', () => {
  it('gives a compendium item with its record and what a sheet needs of it', () => {
    const item = messageItemFromRecord(shield, 2);
    expect(item).toMatchObject({
      kind: 'item',
      name: 'Shield',
      quantity: 2,
      ref: { kind: 'item', key: 'shield', name: 'Shield' },
      armor: { kind: 'shield', base: 2 },
      state: 'offered',
    });
    expect(item.record).not.toHaveProperty('basedOn');
    expect(item).not.toHaveProperty('attunement');
    expect(messageSummary(given(item))).toBe('Item: 2 × Shield');
  });

  it('gives an item by name, and holds a quantity to whole numbers from 1', () => {
    expect(messageItemByName('  Rope  ', 0)).toEqual({
      kind: 'item',
      name: 'Rope',
      quantity: 1,
      state: 'offered',
    });
    expect(messageItemByName('   ', 1)).toBeNull();
    expect(itemQuantity(2.7)).toBe(2);
    expect(itemQuantity(Number.NaN)).toBe(1);
    expect(itemQuantity(1e9)).toBe(9999);
    expect(itemLine({ name: 'Rope', quantity: 1 })).toBe('Rope');
  });

  it('gives from a sheet no more than the sheet has, saying where it came from', () => {
    const row = { id: 'i1', name: 'Torch', quantity: 3, uses: { max: 2, used: 1, reset: 'dawn' } };
    const item = messageItemFromSheet(row as Sheet['equipment'][number], 5, 'char-1');
    expect(item).toMatchObject({
      name: 'Torch',
      quantity: 3,
      uses: { max: 2, used: 1 },
      from: { characterId: 'char-1', itemId: 'i1' },
      state: 'offered',
    });
  });

  it('lets anyone but its giver take it, once, and only its giver take it back', () => {
    const m = given(messageItemByName('Rope', 1)!, 'brannoc');
    expect(takeProblem(m, 'brannoc')).toMatch(/take it back/);
    expect(takeProblem(m, 'gm')).toBeNull();
    expect(returnProblem(m, 'gm')).toMatch(/Only who gave it/);
    expect(returnProblem(m, 'brannoc')).toBeNull();

    const taken = withItemTaken(m, 'wren', '2026-12-13T11:00:00.000Z', 'char-2');
    expect(taken.attachment).toMatchObject({
      state: 'taken',
      taken: { by: 'wren', characterId: 'char-2' },
    });
    expect(takeProblem(taken, 'gm')).toBe('That item was already taken.');
    expect(returnProblem(taken, 'brannoc')).toBe('That item was already taken.');

    const back = withItemReturned(m, '2026-12-13T11:00:00.000Z');
    expect(back.attachment).toMatchObject({ state: 'returned' });
    expect(takeProblem(back, 'gm')).toBe('That item was taken back.');
    expect(takeProblem({ ...m, attachment: undefined, text: 'hi' }, 'gm')).toMatch(/gives nothing/);
  });

  it('says where an item is now', () => {
    const nameOf = (s: string) => (s === 'gm' ? 'the GM' : s);
    const m = given(messageItemByName('Rope', 1)!, 'brannoc');
    const item = (x: Message) => x.attachment as MessageItem;
    expect(itemStateText(item(m), nameOf, ['brannoc'])).toBe('Offered');
    const taken = withItemTaken(m, 'gm', '2026-12-13T11:00:00.000Z');
    expect(itemStateText(item(taken), nameOf, ['brannoc'])).toBe('Taken by the GM');
    expect(itemStateText(item(taken), nameOf, ['gm'])).toBe('You took it');
    expect(itemStateText(item(withItemReturned(m, 'x')), nameOf, [])).toBe('Taken back');
  });

  it('adds a given item to a plain stack of the same thing, else as a new row', () => {
    const rope = messageItemByName('Rope', 2)!;
    const had = sheet([{ id: 'r', name: 'rope', quantity: 1 }]);
    expect(sheetWithItem(had, rope, 'new').equipment).toEqual([
      { id: 'r', name: 'rope', quantity: 3 },
    ]);
    // Kept somewhere else, or linked to another record: a row of its own.
    const away = sheet([{ id: 'r', name: 'Rope', quantity: 1, place: 'Mount' }]);
    expect(sheetWithItem(away, rope, 'new').equipment).toHaveLength(2);
    const shieldItem = messageItemFromRecord(shield, 1);
    expect(sheetWithItem(sheet([]), shieldItem, 'new').equipment).toEqual([
      {
        id: 'new',
        name: 'Shield',
        quantity: 1,
        ref: { kind: 'item', key: 'shield', name: 'Shield' },
        armor: { kind: 'shield', base: 2 },
      },
    ]);
  });

  it('takes a given item off the row it came from, and the row when none are left', () => {
    const had = sheet([{ id: 't', name: 'Torch', quantity: 3 }]);
    expect(sheetWithoutItem(had, 't', 2).equipment).toEqual([
      { id: 't', name: 'Torch', quantity: 1 },
    ]);
    expect(sheetWithoutItem(had, 't', 3).equipment).toEqual([]);
    expect(sheetWithoutItem(had, 'gone', 1)).toBe(had);
  });

  it('counts what a row has on offer still, not what was taken or taken back', () => {
    const torch = { id: 't', name: 'Torch', quantity: 3 };
    const offered = given(messageItemFromSheet(torch, 2, 'mine-a'), 'brannoc', 'm1');
    const again = given(messageItemFromSheet(torch, 1, 'mine-a'), 'brannoc', 'm2');
    const taken = withItemTaken(
      given(messageItemFromSheet(torch, 1, 'mine-a'), 'brannoc', 'm3'),
      'pip',
      'x',
    );
    const back = withItemReturned(
      given(messageItemFromSheet(torch, 1, 'mine-a'), 'brannoc', 'm4'),
      'x',
    );
    const otherRow = given(
      messageItemFromSheet({ ...torch, id: 'u' }, 1, 'mine-a'),
      'brannoc',
      'm5',
    );
    const list = [{ messages: [offered, taken, back] }, { messages: [again, otherRow] }];
    expect(itemOnOffer(list, 'mine-a', 't')).toBe(3);
    expect(itemOnOffer(list, 'mine-b', 't')).toBe(0);
  });

  it('takes back whole the newest offers a row no longer covers, never making one smaller', () => {
    const torch = { id: 't', name: 'Torch', quantity: 3 };
    const sheet = (quantity: number | null): Sheet => ({
      ...blankSheet(),
      equipment: quantity === null ? [] : [{ ...torch, quantity }],
    });
    const first = given(messageItemFromSheet(torch, 2, 'mine-a'), 'brannoc', 'm1');
    const second = given(messageItemFromSheet(torch, 1, 'mine-a'), 'brannoc', 'm2');
    const taken = withItemTaken(
      given(messageItemFromSheet(torch, 3, 'mine-a'), 'brannoc', 'm0'),
      'pip',
      'x',
    );
    const notMine = given(messageItemFromSheet(torch, 3, 'mine-a'), 'wren', 'm3');
    const list = [
      { id: 'c1', messages: [taken, first] },
      { id: 'c2', messages: [second, notMine] },
    ];
    const mine = new Map([['mine-a', 'brannoc']]);
    const over = (q: number | null) =>
      offersTooLarge(list, mine, new Map([['mine-a', sheet(q)]])).map((o) => [
        o.conversationId,
        o.messageId,
        o.quantity,
        o.have,
      ]);
    expect(over(3)).toEqual([]);
    // Two left: the newer offer of one goes, though taking back one of the first's two would do.
    expect(over(2)).toEqual([['c2', 'm2', 1, 2]]);
    expect(over(1)).toEqual([
      ['c2', 'm2', 1, 1],
      ['c1', 'm1', 2, 1],
    ]);
    // The row gone: everything it offered.
    expect(over(null)).toEqual([
      ['c2', 'm2', 1, 0],
      ['c1', 'm1', 2, 0],
    ]);
    const [o] = offersTooLarge(list, mine, new Map([['mine-a', sheet(2)]]));
    expect(o).toMatchObject({ as: 'brannoc', characterId: 'mine-a', name: 'Torch' });
    // A character without a sheet here, or paired with another PC, is not this Library's to judge.
    expect(offersTooLarge(list, new Map(), new Map([['mine-a', sheet(0)]]))).toEqual([]);
    expect(offersTooLarge(list, mine, new Map())).toEqual([]);
  });

  it('finds what this Library still has to do: items taken onto, and given from, its sheets', () => {
    const fromSheet = messageItemFromSheet({ id: 't', name: 'Torch', quantity: 3 }, 2, 'mine-a');
    const toMine = withItemTaken(
      given(messageItemByName('Rope', 1)!, 'gm', 'm1'),
      'pip',
      'x',
      'mine-b',
    );
    const mineGiven = withItemTaken(given(fromSheet, 'brannoc', 'm2'), 'wren', 'x', 'theirs');
    const offered = given(messageItemByName('Lamp', 1)!, 'gm', 'm3');
    const list = [{ messages: [toMine, mineGiven, offered] }];
    const pairs = new Map([
      ['mine-a', 'brannoc'],
      ['mine-b', 'pip'],
    ]);
    const due = handoffsDue(list, pairs, new Set());
    expect(due.map((h) => h.key)).toEqual(['m1:in', 'm2:out']);
    expect(handoffsDue(list, pairs, new Set(['m1:in', 'm2:out']))).toEqual([]);
    expect(handoffsDue(list, new Map([['someone-else', 'pip']]), new Set())).toEqual([]);

    const mine = sheet([{ id: 't', name: 'Torch', quantity: 3 }]);
    expect(sheetAfterHandoff(mine, due[1]!, 'n').equipment).toEqual([
      { id: 't', name: 'Torch', quantity: 1 },
    ]);
    expect(sheetAfterHandoff(sheet([]), due[0]!, 'n').equipment).toEqual([
      { id: 'n', name: 'Rope', quantity: 1 },
    ]);
  });

  it('counts every taken item as done both ways, for a Trifold that lost its record', () => {
    const taken = withItemTaken(given(messageItemByName('Rope', 1)!, 'gm', 'm1'), 'pip', 'x');
    const offered = given(messageItemByName('Lamp', 1)!, 'gm', 'm2');
    expect(handoffKeysOf([{ messages: [taken, offered] }])).toEqual(['m1:in', 'm1:out']);
  });

  it('acts only on what the PC paired with a character gave or took, whatever ids a page stated', () => {
    // Wren's player names mine-a's row as where their offer came from, and takes Pip's Rope
    // naming mine-b: neither was this Library's PC, so its sheets stay as they are.
    const forgedFrom = withItemTaken(
      given(
        messageItemFromSheet({ id: 't', name: 'Torch', quantity: 3 }, 9999, 'mine-a'),
        'wren',
        'm1',
      ),
      'gm',
      'x',
    );
    const forgedTake = withItemTaken(
      given(messageItemByName('Rope', 1)!, 'gm', 'm2'),
      'wren',
      'x',
      'mine-b',
    );
    const pairs = new Map([
      ['mine-a', 'brannoc'],
      ['mine-b', 'pip'],
    ]);
    expect(handoffsDue([{ messages: [forgedFrom, forgedTake] }], pairs, new Set())).toEqual([]);
  });
});
