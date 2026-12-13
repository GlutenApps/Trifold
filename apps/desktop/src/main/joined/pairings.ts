import type { SheetPairing, SyncBase } from '@trifold/schema';

/**
 * A joined campaign's pairings (ADR 0091, ADR 0093): which of the player's characters is the
 * sheet for which PC held at the table. Each PC and each character has at most one pairing; a
 * pairing with no PC yet (`pcId: null`) is a character waiting for its card, and several may
 * wait. These change a list and hand back a new one.
 */

/** The pairing for a PC, or the first character waiting for one (`null`). */
export function pairingOf(
  sheets: readonly SheetPairing[],
  pcId: string | null,
): SheetPairing | undefined {
  return sheets.find((s) => s.pcId === pcId);
}

/**
 * Pairs a character with a PC, or sets it waiting for one (`null`), or takes a PC's pairing away
 * with a null character. The character's pairing with any other PC goes, and so does the PC's
 * with another character; other characters waiting stay (ADR 0093). What was last in step
 * (ADR 0093), and the picture sent for it (ADR 0101), are kept only when the same character stays
 * with the same PC. A character with a PC set waiting again keeps the picture sent for that PC,
 * with the PC it went to (`pictureFor`), for when the table gives the same card back.
 */
export function pair(
  sheets: readonly SheetPairing[],
  pcId: string | null,
  characterId: string | null,
): SheetPairing[] {
  const before =
    pcId === null
      ? sheets.find((s) => s.pcId === null && s.characterId === characterId)
      : pairingOf(sheets, pcId);
  const rest = sheets.filter(
    (s) =>
      (pcId === null || s.pcId !== pcId) && (characterId === null || s.characterId !== characterId),
  );
  if (characterId === null) return rest;
  if (before?.characterId === characterId) {
    const { synced, pictureSent, pictureFor } = before;
    return [
      ...rest,
      {
        pcId,
        characterId,
        synced,
        ...(pictureSent ? { pictureSent } : {}),
        ...(pictureFor ? { pictureFor } : {}),
      },
    ];
  }
  const had = sheets.find((s) => s.characterId === characterId);
  if (pcId === null && had?.pcId && had.pictureSent) {
    return [
      ...rest,
      { pcId, characterId, synced: null, pictureSent: had.pictureSent, pictureFor: had.pcId },
    ];
  }
  if (pcId !== null && had?.pcId === null) return [...rest, onCard(had, pcId)];
  return [...rest, { pcId, characterId, synced: null }];
}

/**
 * A pairing moved to a PC newly held: it starts afresh, keeping the picture sent only when that
 * PC is the card it was sent for (`pictureFor`, ADR 0101).
 */
function onCard(s: SheetPairing, pcId: string): SheetPairing {
  const { pictureSent, pictureFor, ...moved } = s;
  return {
    ...moved,
    pcId,
    synced: null,
    ...(pictureSent && pictureFor === pcId ? { pictureSent } : {}),
  };
}

/** Takes a character's pairing away, whichever PC it is with. */
export function unpairCharacter(
  sheets: readonly SheetPairing[],
  characterId: string,
): SheetPairing[] {
  return sheets.filter((s) => s.characterId !== characterId);
}

/**
 * The player took a character out of the campaign (ADR 0093): one still waiting for its card
 * simply goes; one with a PC is marked leaving, for the table to hear at the next connection.
 */
export function leaveCharacter(
  sheets: readonly SheetPairing[],
  characterId: string,
): SheetPairing[] {
  return sheets.flatMap((s) =>
    s.characterId !== characterId ? [s] : s.pcId === null ? [] : [{ ...s, leaving: true }],
  );
}

/**
 * The table says a PC is out of the campaign (ADR 0093): its pairing goes, found by the PC or by
 * the character the card was for. `asked` is whether the player had taken it out themselves.
 */
export function dropRemoved(
  sheets: readonly SheetPairing[],
  pcId: string,
  character: string | undefined,
): { sheets: SheetPairing[]; gone: SheetPairing | undefined; asked: boolean } {
  const gone =
    sheets.find((s) => s.pcId === pcId) ??
    (character ? sheets.find((s) => s.characterId === character && s.pcId !== null) : undefined);
  return {
    sheets: sheets.filter((s) => s !== gone),
    gone,
    asked: !!gone?.leaving,
  };
}

/**
 * The PCs newly held find their characters (ADR 0091, ADR 0093). A table that adds characters
 * itself names each card's character: a pairing for that character, waiting or with a PC no
 * longer held, moves to it, unless the PC has a sheet already. An older table names none: the
 * first character waiting goes to the first of the PCs newly held that has none, which is the
 * card its GM made for Ask your GM to add. The same list when nothing changes.
 */
export function pairHeld(
  sheets: readonly SheetPairing[],
  held: readonly { id: string; character?: string | undefined }[],
  fresh: readonly string[],
  byCharacter: boolean,
): readonly SheetPairing[] {
  if (!byCharacter) {
    const pending = pairingOf(sheets, null);
    if (!pending) return sheets;
    const free = fresh.find((id) => !pairingOf(sheets, id));
    if (!free) return sheets;
    return sheets.map((s) => (s === pending ? onCard(s, free) : s));
  }
  const heldIds = new Set(held.map((pc) => pc.id));
  let next = sheets;
  for (const pc of held) {
    if (!pc.character || pairingOf(next, pc.id)) continue;
    // One the player is taking out of the campaign stays out (ADR 0093).
    const found = next.find(
      (s) =>
        s.characterId === pc.character && !s.leaving && (s.pcId === null || !heldIds.has(s.pcId)),
    );
    if (!found) continue;
    // A new PC has neither the card's values nor the picture the old one had; the same card
    // given back has the picture.
    next = next.map((s) => (s === found ? onCard(s, pc.id) : s));
  }
  return next;
}

/** Notes the picture sent for a PC's pairing (ADR 0101), when the same character is paired. */
export function notePictureSent(
  sheets: readonly SheetPairing[],
  pcId: string,
  characterId: string,
  path: string,
): SheetPairing[] {
  return sheets.map((s) =>
    s.pcId === pcId && s.characterId === characterId ? { ...s, pictureSent: path } : s,
  );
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
