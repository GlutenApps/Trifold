import { useEffect, useRef, useState } from 'react';
import { ulid } from 'ulid';
import { create } from 'zustand';
import { handoffsDue, itemLine, offersTooLarge, sheetAfterHandoff } from '@trifold/rules';
import { errorMessage, type Sheet } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { characterSlot, hasPendingSave } from '../../stores/pendingSaves';
import type { Connection } from '../../../playerUi/connection';
import { useLibraryCharacters } from './CharacterLink';

/** How long before what was done is read again, after a read failed; and noted again. */
const HANDOFFS_RETRY_MS = 15_000;

/**
 * How long a row must stay short of what it has on offer before the offer is taken back: long
 * enough that a quantity being typed over (3 cleared to type 13) takes nothing back.
 */
export const OFFER_SHORT_MS = 2_000;

/**
 * Why Trifold took an offer back, or took less off a sheet than an item that left it (audit
 * msg-player#8): said in the player console's Messages until dismissed.
 */
export const useItemNotices = create<{ notices: string[]; clear(): void }>((set) => ({
  notices: [],
  clear: () => set({ notices: [] }),
}));

function notice(text: string): void {
  useItemNotices.setState((s) => ({ notices: [...s.notices.filter((n) => n !== text), text] }));
}

/** What a row has, as a sentence says it: "only 1", or "none left". */
function haveText(have: number): string {
  return have === 0 ? 'none left' : `only ${have}`;
}

/**
 * Handoffs done on a sheet here and not yet noted in `handoffs.json` (audit msg-player#7): each by
 * its key, with its campaign and the character whose sheet changed (none when it had no sheet).
 * One is noted only once that sheet's change is written, so a quit in between leaves the item to
 * be done again on the sheet as it was, never done twice. Kept outside any component, so leaving
 * the table does not lose one waiting for its note.
 */
const toNote = new Map<string, { campaignId: string; characterId: string | null }>();
let noting = false;
let retry: ReturnType<typeof setTimeout> | undefined;

/** Notes every handoff whose sheet is written; one that fails is tried again in a while. */
async function noteWritten(): Promise<void> {
  if (noting) return;
  noting = true;
  clearTimeout(retry);
  retry = undefined;
  try {
    const byCampaign = new Map<string, string[]>();
    for (const [key, h] of toNote) {
      // A sheet whose change is not written yet (its save failed and waits): not yet.
      if (h.characterId && hasPendingSave(characterSlot(h.characterId))) continue;
      byCampaign.set(h.campaignId, [...(byCampaign.get(h.campaignId) ?? []), key]);
    }
    for (const [campaignId, keys] of byCampaign) {
      try {
        await window.trifold.joined.noteHandoffs(campaignId, keys);
        for (const key of keys) toNote.delete(key);
      } catch (err) {
        // Not noted, the next launch would do these again: said where the sheets are, and tried
        // again in a while.
        useCharacterStore.setState({
          error: `Items given in messages could not be noted as done, and may be added again the next time Trifold opens: ${errorMessage(err)}`,
        });
        void window.trifold.app
          .reportError('items in messages', `could not note what was done: ${errorMessage(err)}`)
          .catch(() => undefined);
      }
    }
  } finally {
    noting = false;
    if (toNote.size > 0) retry = setTimeout(() => void noteWritten(), HANDOFFS_RETRY_MS);
  }
}

/** For tests: forgets what waits to be noted. */
export function resetHandoffNotes(): void {
  useItemNotices.setState({ notices: [] });
  toNote.clear();
  clearTimeout(retry);
  retry = undefined;
  noting = false;
}

/**
 * Items given in messages, on this Library's own sheets (ADR 0103): an item taken onto one of its
 * characters is added to that sheet, and an item one of them gave leaves its sheet once someone
 * took it. The table says what was taken and onto which character; only a character paired here
 * with the PC that gave or took the item changes (`handoffsDue`). `joined/<id>/handoffs.json`
 * keeps what was done here, so each is done once, whenever this Trifold next hears of it; a
 * handoff is noted there only once its sheet is written (`noteWritten`).
 */
export function useItemHandoffs(conn: Connection): void {
  const campaignId = useJoinedStore((s) => s.current?.campaignId ?? null);
  const pairings = useJoinedStore((s) => s.current?.sheets);
  const { characters, loaded } = useLibraryCharacters();
  const change = useCharacterStore((s) => s.change);
  const flush = useCharacterStore((s) => s.flush);
  const talk = conn.talk;
  /** What was done, once read for this campaign. */
  const done = useRef<{ campaignId: string; keys: Set<string> } | null>(null);
  const [ready, setReady] = useState<string | null>(null);

  useEffect(() => {
    done.current = null;
    setReady(null);
    if (!campaignId) return;
    let stale = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = (first: boolean) =>
      window.trifold.joined
        .handoffs(campaignId)
        .then((keys) => {
          if (stale) return;
          // What waits to be noted was done too, though the file does not say so yet.
          const waiting = [...toNote].filter(([, h]) => h.campaignId === campaignId);
          done.current = { campaignId, keys: new Set([...keys, ...waiting.map(([k]) => k)]) };
          setReady(campaignId);
        })
        .catch((err: unknown) => {
          // Unread, nothing is done: doing it again could give an item twice. The file may be
          // held for a moment (a sync program, say), so it is read again in a while.
          if (first) {
            void window.trifold.app
              .reportError(
                'items in messages',
                `could not read what was done: ${errorMessage(err)}`,
              )
              .catch(() => undefined);
          }
          if (!stale) retry = setTimeout(() => void read(false), HANDOFFS_RETRY_MS);
        });
    void read(true);
    return () => {
      stale = true;
      clearTimeout(retry);
    };
  }, [campaignId]);

  useEffect(() => {
    const kept = done.current;
    if (
      !talk ||
      !loaded ||
      !campaignId ||
      ready !== campaignId ||
      kept?.campaignId !== campaignId
    ) {
      return;
    }
    // This campaign's characters with a sheet, each by the PC it is the sheet for.
    const sheets = new Set(
      characters.filter((c) => c.kind === 'trifold' && c.sheet).map((c) => c.id),
    );
    const mine = new Map<string, string>();
    for (const p of pairings ?? []) {
      if (p.pcId && sheets.has(p.characterId)) mine.set(p.characterId, p.pcId);
    }
    const due = handoffsDue(talk.list, mine, kept.keys);
    if (due.length === 0) return;
    const changed = new Set<string>();
    for (const h of due) {
      // The sheet as it is after the handoffs before this one.
      const character = useCharacterStore.getState().characters.find((c) => c.id === h.characterId);
      kept.keys.add(h.key);
      if (!character?.sheet) {
        toNote.set(h.key, { campaignId, characterId: null });
        continue;
      }
      if (h.direction === 'out' && h.item.from) {
        // Taken before this Trifold could take the offer back (it was away): what the row lacks
        // is said, not quietly made up (audit msg-player#8).
        const have =
          character.sheet.equipment.find((i) => i.id === h.item.from!.itemId)?.quantity ?? 0;
        if (have < h.item.quantity) {
          const by = h.item.taken?.by;
          const taker =
            by === 'gm' ? 'The GM' : (talk.party.find((p) => p.id === by)?.name ?? 'Someone');
          notice(
            `${taker} took ${itemLine(h.item)} from ${character.name}, who had ${haveText(have)}, so ${have === 0 ? 'nothing was' : `only ${have} was`} taken off the sheet.`,
          );
        }
      }
      change(character.id, { sheet: sheetAfterHandoff(character.sheet, h, ulid()) });
      changed.add(character.id);
      toNote.set(h.key, { campaignId, characterId: character.id });
    }
    // Each sheet is written first, then what was done is noted: never noted before it is on the
    // sheet, so a quit between the two does it again on the sheet as it was.
    void Promise.all([...changed].map((id) => flush(id))).then(noteWritten, noteWritten);
  }, [talk, characters, pairings, loaded, ready, campaignId, change, flush]);

  // An offer its row no longer covers (some used, or the row deleted) is taken back whole and
  // the player told why (audit msg-player#8): an offer is never made smaller here.
  const live = conn.link === 'open' && conn.messages;
  const latest = useRef(conn);
  latest.current = conn;
  /** Offers asked back already, so one waiting for the table's answer is not asked twice. */
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!talk || !live || !loaded) return;
    const tooLarge = () => {
      const sheets = new Map<string, Sheet>();
      const mine = new Map<string, string>();
      const all = useCharacterStore.getState().characters;
      for (const p of pairings ?? []) {
        const c = all.find((x) => x.id === p.characterId);
        if (p.pcId && c?.kind === 'trifold' && c.sheet) {
          sheets.set(c.id, c.sheet);
          mine.set(c.id, p.pcId);
        }
      }
      // Only a PC this device holds now can take its offer back.
      const held = new Set(
        (latest.current.view?.mine ?? []).filter((m) => m.kind === 'pc').map((m) => m.id),
      );
      const list = latest.current.talk?.list ?? [];
      return offersTooLarge(list, mine, sheets).filter(
        (o) => held.has(o.as) && !asked.current.has(o.messageId),
      );
    };
    if (tooLarge().length === 0) return;
    // Looked at again once the row has stayed short a while (a quantity being typed).
    const timer = setTimeout(() => {
      const c = latest.current;
      if (c.link !== 'open' || !c.messages) return;
      for (const o of tooLarge()) {
        asked.current.add(o.messageId);
        const name = useCharacterStore
          .getState()
          .characters.find((x) => x.id === o.characterId)?.name;
        void Promise.resolve(
          c.sendMessage({
            type: 'messageItem',
            as: o.as,
            conversationId: o.conversationId,
            messageId: o.messageId,
            action: 'return',
          }),
        ).then(
          () =>
            notice(
              `Your offer of ${itemLine(o)} was taken back: ${name ?? 'your character'} has ${haveText(o.have)}. Offer what is left again if you like.`,
            ),
          (err: unknown) => {
            // Asked again the next time anything changes.
            asked.current.delete(o.messageId);
            notice(`Your offer of ${itemLine(o)} could not be taken back: ${errorMessage(err)}`);
          },
        );
      }
    }, OFFER_SHORT_MS);
    return () => clearTimeout(timer);
  }, [talk, characters, pairings, loaded, live, conn.view]);
}
