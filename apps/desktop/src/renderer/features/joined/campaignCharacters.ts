import { useEffect, useRef } from 'react';
import type { SheetOffer } from '@trifold/api';
import { offeredStatus, tableNumbers } from '@trifold/rules';
import type { Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { useLibraryCharacters } from './CharacterLink';

/** What a card is made from when a character is brought to the table (ADR 0072, ADR 0093). */
export function broughtOffer(character: Character): SheetOffer {
  const status = offeredStatus(character);
  return {
    name: character.name,
    numbers: tableNumbers(character),
    ...(character.sheetUrl ? { sheetUrl: character.sheetUrl } : {}),
    // Played away from a table first (ADR 0090): the new card starts where it is.
    ...(status ? { status } : {}),
  };
}

/**
 * How long a character new to the campaign is left before it is set waiting: New character and
 * the builder make one in the campaign and pair it with a PC straight after, and that pairing
 * must land first, or the table would be brought a second card for it.
 */
export const SETTLE_MS = 1500;

/**
 * The open joined campaign's characters (ADR 0093). A character is in the campaign when its own
 * campaign says so, set in the Library, by New character or by Add a character, offline too:
 * each one without a pairing gets one that waits for its card. At a table that adds characters
 * itself, each waiting one is brought at once, and the table makes its card or gives back the
 * one it has; an older table waits for Ask your GM to add, one at a time. A character taken out
 * of the campaign while its PC is at the table is told to the table the same way (`leave`), and
 * its pairing goes when the table answers `removed`.
 */
export function useCampaignCharacters(conn: Connection, label: string): void {
  const { characters, loaded } = useLibraryCharacters();
  const current = useJoinedStore((s) => s.current);
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  /** Characters set waiting, or about to be, so none is asked for twice. */
  const waited = useRef(new Set<string>());
  const timers = useRef(new Set<number>());
  /** Characters brought on this connection, so each is sent once. */
  const brought = useRef(new Set<string>());
  /** Characters whose leaving was sent on this connection. */
  const leaving = useRef(new Set<string>());

  useEffect(() => {
    if (conn.link !== 'open') {
      brought.current.clear();
      leaving.current.clear();
    }
  }, [conn.link]);

  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const t of all) window.clearTimeout(t);
      all.clear();
    };
  }, []);

  useEffect(() => {
    if (!current || !loaded) return;
    const campaignId = current.campaignId;
    const unpaired = (id: string) => {
      const now = useJoinedStore.getState().current;
      const c = useCharacterStore.getState().characters.find((x) => x.id === id);
      return (
        now?.campaignId === campaignId &&
        !!c &&
        !c.archived &&
        c.campaign?.campaignId === campaignId &&
        !now.sheets.some((p) => p.characterId === id)
      );
    };
    for (const c of characters) {
      if (waited.current.has(c.id) || !unpaired(c.id)) continue;
      waited.current.add(c.id);
      const t = window.setTimeout(() => {
        timers.current.delete(t);
        // Once saved, the pairing itself says it waits; one taken away later can wait again.
        if (unpaired(c.id))
          void linkCharacter(null, c.id).finally(() => waited.current.delete(c.id));
        else waited.current.delete(c.id);
      }, SETTLE_MS);
      timers.current.add(t);
    }
  }, [characters, loaded, current, linkCharacter]);

  const { send, link, addsCharacters } = conn;
  useEffect(() => {
    if (link !== 'open' || !addsCharacters || !current) return;
    // One that got its card, or stopped leaving, may be brought or taken out again later.
    for (const id of brought.current) {
      if (!current.sheets.some((p) => p.characterId === id && p.pcId === null)) {
        brought.current.delete(id);
      }
    }
    for (const id of leaving.current) {
      if (!current.sheets.some((p) => p.characterId === id && p.leaving)) {
        leaving.current.delete(id);
      }
    }
    for (const p of current.sheets) {
      if (p.leaving && p.pcId !== null && !leaving.current.has(p.characterId)) {
        leaving.current.add(p.characterId);
        send({ type: 'leave', creatureId: p.pcId, character: p.characterId });
      }
      if (p.pcId !== null || brought.current.has(p.characterId)) continue;
      const character = characters.find((c) => c.id === p.characterId);
      if (!character || character.archived) continue;
      brought.current.add(character.id);
      send({ type: 'sheetOffer', label, character: character.id, offer: broughtOffer(character) });
    }
  }, [link, addsCharacters, current, characters, send, label]);
}
