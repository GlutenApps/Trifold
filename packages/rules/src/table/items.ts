import {
  MESSAGE_ITEM_QUANTITY_MAX,
  type CompendiumRecord,
  type Message,
  type MessageItem,
  type Sheet,
  type SheetItem,
  type Speaker,
} from '@trifold/schema';
import { itemArmor } from '../character/equipment';
import { normalizeKey } from '../normalizeKey';

/**
 * Items given in messages (ADR 0103): what a message carries of an item, who may take it or take
 * it back, and what that does to a Trifold sheet. An item is offered until someone else in the
 * conversation takes it or its giver takes it back. A player's item leaves their sheet only when
 * it is taken, so an item nobody takes is never lost.
 */

/** A quantity a message can give: a whole number from 1. */
export function itemQuantity(n: number): number {
  return Math.min(MESSAGE_ITEM_QUANTITY_MAX, Math.max(1, Math.trunc(Number.isFinite(n) ? n : 1)));
}

/** An item from the compendium, as the GM gives it: the record goes with it. */
export function messageItemFromRecord(record: CompendiumRecord, quantity: number): MessageItem {
  const { basedOn: _basedOn, ...kept } = record;
  const name = (record.displayName || record.name).slice(0, 120);
  const armor = record.kind === 'item' ? itemArmor(record.displayName, record.data) : undefined;
  const attunement = record.kind === 'item' && !!record.data.requiresAttunement;
  return {
    kind: 'item',
    name,
    quantity: itemQuantity(quantity),
    record: kept as CompendiumRecord,
    ref: { kind: 'item', key: record.key, name },
    ...(attunement ? { attunement: true } : {}),
    ...(armor ? { armor } : {}),
    state: 'offered',
  };
}

/** An item the GM gives by name alone. */
export function messageItemByName(name: string, quantity: number): MessageItem | null {
  const trimmed = name.trim().slice(0, 120);
  if (!trimmed) return null;
  return { kind: 'item', name: trimmed, quantity: itemQuantity(quantity), state: 'offered' };
}

/**
 * An item from a player's Trifold sheet, as they give it: `quantity` of it (at most what the
 * sheet has), with what the sheet knew of it, and where it came from so it can leave the sheet
 * once it is taken.
 */
export function messageItemFromSheet(
  item: SheetItem,
  quantity: number,
  characterId: string,
): MessageItem {
  return {
    kind: 'item',
    name: (item.name || item.ref?.name || 'Item').slice(0, 120),
    quantity: Math.min(itemQuantity(quantity), Math.max(1, item.quantity)),
    ...(item.ref ? { ref: item.ref } : {}),
    ...(item.attunement ? { attunement: true } : {}),
    ...(item.uses ? { uses: item.uses } : {}),
    ...(item.armor ? { armor: item.armor } : {}),
    from: { characterId, itemId: item.id },
    state: 'offered',
  };
}

/**
 * How many of a sheet row are on offer still: given in messages from it and not yet taken or
 * taken back. The row keeps them until they are taken, so they are not to be given again.
 */
export function itemOnOffer(
  list: readonly { messages: readonly Message[] }[],
  characterId: string,
  itemId: string,
): number {
  let n = 0;
  for (const c of list) {
    for (const m of c.messages) {
      const item = itemOf(m);
      if (item?.state === 'offered' && item.from?.characterId === characterId) {
        if (item.from.itemId === itemId) n += item.quantity;
      }
    }
  }
  return n;
}

/** An offer its giver's sheet no longer has enough for, to be taken back (audit msg-player#8). */
export interface OfferTooLarge {
  conversationId: string;
  messageId: string;
  /** The PC that gave it, who takes it back. */
  as: Speaker;
  characterId: string;
  name: string;
  quantity: number;
  /** How many the row has now: none when it is gone. */
  have: number;
}

/**
 * The offers from this Library's sheets that their rows no longer cover (`mine`: character id →
 * the PC it is the sheet for here, as `handoffsDue`): the newest of a row's offers, until what
 * is left on offer fits what the row has. An offer is never made smaller: one its row cannot
 * cover is taken back whole, and the player can offer what is left again.
 */
export function offersTooLarge(
  list: readonly { id: string; messages: readonly Message[] }[],
  mine: ReadonlyMap<string, string>,
  sheets: ReadonlyMap<string, Sheet>,
): OfferTooLarge[] {
  const byRow = new Map<string, { conversationId: string; m: Message; item: MessageItem }[]>();
  for (const c of list) {
    for (const m of c.messages) {
      const item = itemOf(m);
      const from = item?.from;
      if (!item || item.state !== 'offered' || !from) continue;
      if (!sheets.has(from.characterId) || mine.get(from.characterId) !== m.from) continue;
      const key = `${from.characterId}\u0000${from.itemId}`;
      byRow.set(key, [...(byRow.get(key) ?? []), { conversationId: c.id, m, item }]);
    }
  }
  const over: OfferTooLarge[] = [];
  for (const offers of byRow.values()) {
    const from = offers[0]!.item.from!;
    const have =
      sheets.get(from.characterId)!.equipment.find((i) => i.id === from.itemId)?.quantity ?? 0;
    let onOffer = offers.reduce((n, o) => n + o.item.quantity, 0);
    // Newest first (message ids are ULIDs): the oldest offers are the ones kept.
    for (const o of [...offers].sort((a, b) => (a.m.id < b.m.id ? 1 : -1))) {
      if (onOffer <= have) break;
      onOffer -= o.item.quantity;
      over.push({
        conversationId: o.conversationId,
        messageId: o.m.id,
        as: o.m.from,
        characterId: from.characterId,
        name: o.item.name,
        quantity: o.item.quantity,
        have: Math.max(0, have),
      });
    }
  }
  return over;
}

/** The item a message gives, or none. */
export function itemOf(m: Message): MessageItem | undefined {
  return m.attachment?.kind === 'item' ? m.attachment : undefined;
}

/** Why `by` cannot take the message's item, or null when they can. */
export function takeProblem(m: Message, by: Speaker): string | null {
  const item = itemOf(m);
  if (!item) return 'That message gives nothing.';
  if (item.state === 'taken') return 'That item was already taken.';
  if (item.state === 'returned') return 'That item was taken back.';
  if (m.from === by) return 'You gave that item: take it back instead.';
  return null;
}

/** Why `by` cannot take the message's item back, or null when they can. */
export function returnProblem(m: Message, by: Speaker): string | null {
  const item = itemOf(m);
  if (!item) return 'That message gives nothing.';
  if (m.from !== by) return 'Only who gave it can take it back.';
  if (item.state === 'taken') return 'That item was already taken.';
  if (item.state === 'returned') return 'That item was taken back.';
  return null;
}

/** The message with its item taken by `by`, onto `characterId`'s sheet when there is one. */
export function withItemTaken(m: Message, by: Speaker, at: string, characterId?: string): Message {
  const item = itemOf(m);
  if (!item) return m;
  return {
    ...m,
    attachment: {
      ...item,
      state: 'taken',
      taken: { by, at, ...(characterId ? { characterId } : {}) },
    },
  };
}

/** The message with its item taken back by its giver. */
export function withItemReturned(m: Message, at: string): Message {
  const item = itemOf(m);
  if (!item) return m;
  return { ...m, attachment: { ...item, state: 'returned', returnedAt: at } };
}

/** What an item card says of where the item is now. */
export function itemStateText(
  item: MessageItem,
  nameOf: (who: Speaker) => string,
  readers: readonly Speaker[],
): string {
  if (item.state === 'returned') return 'Taken back';
  if (item.state === 'offered') return 'Offered';
  const by = item.taken?.by;
  if (by && readers.includes(by)) return 'You took it';
  return by ? `Taken by ${nameOf(by)}` : 'Taken';
}

/** How an item reads in one line: "Rope" or "3 × Potion of healing". */
export function itemLine(item: { name: string; quantity: number }): string {
  return item.quantity === 1 ? item.name : `${item.quantity} × ${item.name}`;
}

/**
 * A sheet with a given item added. One the sheet already has a plain stack of (the same name and
 * link, no charges) adds to that stack; anything else is a new row, on the character, not
 * equipped or attuned.
 */
export function sheetWithItem(sheet: Sheet, item: MessageItem, id: string): Sheet {
  const key = normalizeKey(item.name);
  const plain = !item.uses;
  const stack = plain
    ? sheet.equipment.find(
        (i) =>
          !i.uses &&
          !i.place &&
          normalizeKey(i.name) === key &&
          (i.ref?.key ?? null) === (item.ref?.key ?? null),
      )
    : undefined;
  if (stack) {
    return {
      ...sheet,
      equipment: sheet.equipment.map((i) =>
        i === stack ? { ...i, quantity: Math.min(9999, i.quantity + item.quantity) } : i,
      ),
    };
  }
  const added: SheetItem = {
    id,
    name: item.name,
    quantity: item.quantity,
    ...(item.ref ? { ref: item.ref } : {}),
    ...(item.attunement ? { attunement: true } : {}),
    ...(item.uses ? { uses: item.uses } : {}),
    ...(item.armor ? { armor: item.armor } : {}),
  };
  return { ...sheet, equipment: [...sheet.equipment, added] };
}

/**
 * A sheet with a given item gone: `quantity` fewer of the row it was given from, and the row
 * gone at none. A row that is already gone, or has fewer, loses what it has.
 */
export function sheetWithoutItem(sheet: Sheet, itemId: string, quantity: number): Sheet {
  const row = sheet.equipment.find((i) => i.id === itemId);
  if (!row) return sheet;
  const left = row.quantity - quantity;
  return {
    ...sheet,
    equipment:
      left > 0
        ? sheet.equipment.map((i) => (i === row ? { ...i, quantity: left } : i))
        : sheet.equipment.filter((i) => i !== row),
  };
}

/** One change a player's Trifold makes to its own character's sheet for a message's item. */
export interface Handoff {
  /** `<message id>:in` for an item taken onto the sheet, `<message id>:out` for one given away. */
  key: string;
  direction: 'in' | 'out';
  characterId: string;
  messageId: string;
  item: MessageItem;
}

/**
 * The handoffs still to make on this Library's characters (`mine`: character id → the PC it is
 * the sheet for here): each taken item that went to one of them, and each taken item one of them
 * gave, that `done` does not list. A table only passes on the character ids a page states, so an
 * item counts only when the PC that gave it (out), or took it (in), is the one paired with that
 * character here: no one else's message can add to or take from this Library's sheets.
 */
export function handoffsDue(
  list: readonly { messages: readonly Message[] }[],
  mine: ReadonlyMap<string, string>,
  done: ReadonlySet<string>,
): Handoff[] {
  const due: Handoff[] = [];
  for (const c of list) {
    for (const m of c.messages) {
      const item = itemOf(m);
      if (!item || item.state !== 'taken') continue;
      const to = item.taken?.characterId;
      if (to && mine.get(to) === item.taken?.by && !done.has(`${m.id}:in`)) {
        due.push({ key: `${m.id}:in`, direction: 'in', characterId: to, messageId: m.id, item });
      }
      const from = item.from?.characterId;
      if (from && mine.get(from) === m.from && !done.has(`${m.id}:out`)) {
        due.push({
          key: `${m.id}:out`,
          direction: 'out',
          characterId: from,
          messageId: m.id,
          item,
        });
      }
    }
  }
  return due;
}

/**
 * Every handoff key a list's taken items could have made, either way: what a Trifold that lost
 * its record of what it did counts as done, so nothing it may have done is done twice.
 */
export function handoffKeysOf(list: readonly { messages: readonly Message[] }[]): string[] {
  const keys: string[] = [];
  for (const c of list) {
    for (const m of c.messages) {
      if (itemOf(m)?.state === 'taken') keys.push(`${m.id}:in`, `${m.id}:out`);
    }
  }
  return keys;
}

/** The sheet after a handoff: the item added, or taken away from the row it was given from. */
export function sheetAfterHandoff(sheet: Sheet, h: Handoff, newId: string): Sheet {
  if (h.direction === 'in') return sheetWithItem(sheet, h.item, newId);
  return h.item.from ? sheetWithoutItem(sheet, h.item.from.itemId, h.item.quantity) : sheet;
}
