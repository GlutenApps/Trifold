import type { SheetPairing, SyncBase } from '@trifold/schema';

/**
 * A joined campaign's pairings (ADR 0091): which of the player's characters is the sheet for
 * which PC held at the table. Each PC and each character has at most one pairing, and at most one
 * pairing has no PC yet (`pcId: null`). These change a list and hand back a new one.
 */

/** The pairing for a PC, or for the next PC (`null`). */
export function pairingOf(
  sheets: readonly SheetPairing[],
  pcId: string | null,
): SheetPairing | undefined {
  return sheets.find((s) => s.pcId === pcId);
}

/**
 * Pairs a character with a PC (or with the next PC, `null`), or takes the PC's pairing away with
 * a null character. The character's pairing with any other PC goes; what was last in step
 * (ADR 0093) is kept only when the same character stays with the same PC.
 */
export function pair(
  sheets: readonly SheetPairing[],
  pcId: string | null,
  characterId: string | null,
): SheetPairing[] {
  const before = pairingOf(sheets, pcId);
  const rest = sheets.filter(
    (s) => s.pcId !== pcId && (characterId === null || s.characterId !== characterId),
  );
  if (characterId === null) return rest;
  const synced = before?.characterId === characterId ? before.synced : null;
  return [...rest, { pcId, characterId, synced }];
}

/** Takes a character's pairing away, whichever PC it is with. */
export function unpairCharacter(
  sheets: readonly SheetPairing[],
  characterId: string,
): SheetPairing[] {
  return sheets.filter((s) => s.characterId !== characterId);
}

/**
 * The pairing with no PC yet goes to the first of these PCs that has none (ADR 0091): the
 * caller passes the PCs newly held, so it is the PC the GM made for Ask your GM to add, or the
 * one held when a link from before pairings first connects. The same list when nothing changes.
 */
export function fillPending(
  sheets: readonly SheetPairing[],
  heldPcIds: readonly string[],
): readonly SheetPairing[] {
  const pending = pairingOf(sheets, null);
  if (!pending) return sheets;
  const free = heldPcIds.find((id) => !pairingOf(sheets, id));
  if (!free) return sheets;
  return sheets.map((s) => (s === pending ? { ...s, pcId: free } : s));
}

/**
 * Keeps what the sheet and the card last showed for a PC's pairing (ADR 0093), when the same
 * character is still paired with it.
 */
export function keepSynced(
  sheets: readonly SheetPairing[],
  pcId: string,
  characterId: string,
  synced: SyncBase,
): SheetPairing[] {
  return sheets.map((s) =>
    s.pcId === pcId && s.characterId === characterId ? { ...s, synced } : s,
  );
}
