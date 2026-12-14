import { useEffect, useRef } from 'react';
import { libraryUrl } from '@trifold/api';
import type { Character } from '@trifold/schema';
import { joinedChanged, useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { fitTablePicture } from '../../../playerUi/picture';
import { useLibraryCharacters } from './CharacterLink';

/**
 * A player's own token art (ADR 0101): the picture of each character paired with a PC this
 * Library holds goes to the table, which makes it the PC card's portrait and so its token art.
 * It goes once for each new picture (a new picture is a new file), at the first connection after
 * it changed, and only to a table that takes pictures. A character with no picture sends
 * nothing, and the card keeps whatever portrait it has.
 */
export function usePictureSync(conn: Connection): void {
  const { characters } = useLibraryCharacters();
  const current = useJoinedStore((s) => s.current);
  const { takesPictures, link } = conn;
  const pcIds = (link === 'open' ? (conn.view?.mine ?? []) : [])
    .filter((c) => c.kind === 'pc')
    .map((c) => c.id)
    .join(' ');
  /** PCs whose picture is on its way now. */
  const busy = useRef(new Set<string>());
  /** Pictures that could not be made ready this run, by PC, so they are not tried again. */
  const failed = useRef(new Map<string, string>());

  useEffect(() => {
    if (!current || !takesPictures || link !== 'open') return;
    for (const pcId of pcIds.split(' ').filter(Boolean)) {
      const pairing = current.sheets.find((p) => p.pcId === pcId);
      const character = characters.find((c) => c.id === pairing?.characterId);
      const path = character?.portrait;
      if (!pairing || !character || !path || pairing.leaving) continue;
      if (pairing.pictureSent === path || failed.current.get(pcId) === path) continue;
      if (busy.current.has(pcId)) continue;
      busy.current.add(pcId);
      void sendPicture(current.campaignId, pcId, character, path)
        .then((result) => {
          // One that did not go (the link dropped meanwhile) goes at the next connection.
          if (result === 'failed') failed.current.set(pcId, path);
        })
        .finally(() => busy.current.delete(pcId));
    }
  }, [current, characters, takesPictures, link, pcIds]);
}

/**
 * Fits the character's picture and sends it for the PC: `failed` when it could not be made
 * ready, `dropped` when the link to the table was gone by then. Only a picture that went is
 * noted as sent.
 */
async function sendPicture(
  campaignId: string,
  pcId: string,
  character: Character,
  path: string,
): Promise<'sent' | 'failed' | 'dropped'> {
  let picture;
  try {
    const res = await fetch(libraryUrl(path));
    picture = res.ok ? await fitTablePicture(await res.blob()) : null;
  } catch {
    picture = null;
  }
  if (!picture) return 'failed';
  const went = await window.trifold.joined
    .send(campaignId, { type: 'picture', creatureId: pcId, picture })
    .catch(() => false);
  if (!went) return 'dropped';
  const summary = await window.trifold.joined.pictureSent(campaignId, pcId, character.id, path);
  if (summary) joinedChanged(summary);
  return 'sent';
}
