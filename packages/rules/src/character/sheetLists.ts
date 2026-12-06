import type { SheetItem, SheetSpell } from '@trifold/schema';
import { normalizeKey } from '../normalizeKey';

/**
 * Changes to a sheet's spell and item lists that the sheet and its editing state both make
 * (ADR 0082, ADR 0084): a new row from what an add gives, where items are kept, and when a new
 * name drops a row's compendium link. Pure: a new row's id is handed in.
 */

/**
 * What an add gives: a compendium row picked (its key, the name it shows and, for a spell, its
 * level), or a name typed and added as written.
 */
export type AddedToSheet =
  | { row: { key: string; displayName: string; level?: number | null } }
  | { name: string; level: number };

/** A character attunes to at most this many items. */
export const MAX_ATTUNED = 3;

/** Places always offered for an item, besides the ones the sheet already uses. */
export const PLACE_SUGGESTIONS: readonly string[] = ['Backpack', 'Mount', 'Home'];

/** A new spell row: prepared, linked to the record when one was picked. */
export function spellFromAdded(id: string, added: AddedToSheet): SheetSpell {
  return 'row' in added
    ? {
        id,
        name: added.row.displayName,
        level: Math.min(9, Math.max(0, added.row.level ?? 0)),
        prepared: true,
        ref: { kind: 'spell' as const, key: added.row.key, name: added.row.displayName },
      }
    : { id, name: added.name, level: added.level, prepared: true };
}

/** A new item row: one of it, linked to the record when one was picked. */
export function itemFromAdded(id: string, added: AddedToSheet): SheetItem {
  return 'row' in added
    ? {
        id,
        name: added.row.displayName,
        quantity: 1,
        ref: { kind: 'item', key: added.row.key, name: added.row.displayName },
      }
    : { id, name: added.name, quantity: 1 };
}

/**
 * Whether giving a row this name drops its compendium link: it is linked, and the new name is
 * not the linked record's own.
 */
export function renameDropsLink(
  row: { ref?: { name: string } | undefined },
  name: string,
): boolean {
  return !!row.ref && normalizeKey(name) !== normalizeKey(row.ref.name);
}

/** An item being changed in place, and the place it had when its editor opened. */
export interface HeldItem {
  id: string;
  place: string;
}

/** Holds an item where it is, for its editor. */
export const holdItem = (item: SheetItem): HeldItem => ({
  id: item.id,
  place: item.place?.trim() ?? '',
});

/**
 * Where an item is listed: its own place ('' is on the character), except that the item being
 * changed keeps the place it had when its editor opened, so typing a new place does not move the
 * row (and its editor) away mid-word.
 */
export function itemPlace(item: SheetItem, held: HeldItem | null): string {
  return held?.id === item.id ? held.place : (item.place?.trim() ?? '');
}

/**
 * The places a sheet's items are grouped by, on the character first and then each place by name,
 * and the places to offer when one is typed. `alwaysOnYou` lists "on the character" even when
 * nothing is kept there.
 */
export function itemPlaces(
  equipment: readonly SheetItem[],
  held: HeldItem | null,
  alwaysOnYou = false,
): { places: string[]; suggestions: string[] } {
  const places = [...new Set(equipment.map((i) => itemPlace(i, held)))].sort((a, b) =>
    a === '' ? -1 : b === '' ? 1 : a.localeCompare(b),
  );
  if (alwaysOnYou && !places.includes('')) places.unshift('');
  return {
    places,
    suggestions: [...new Set([...places.filter(Boolean), ...PLACE_SUGGESTIONS])],
  };
}
