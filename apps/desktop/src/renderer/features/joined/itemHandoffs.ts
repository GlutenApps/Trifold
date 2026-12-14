import { useEffect, useRef, useState } from 'react';
import { ulid } from 'ulid';
import { handoffsDue, sheetAfterHandoff } from '@trifold/rules';
import { errorMessage } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { useLibraryCharacters } from './CharacterLink';

/** How long before what was done is read again, after a read failed. */
const HANDOFFS_RETRY_MS = 15_000;

/**
 * Items given in messages, on this Library's own sheets (ADR 0103): an item taken onto one of its
 * characters is added to that sheet, and an item one of them gave leaves its sheet once someone
 * took it. The table says what was taken and onto which character; only a character paired here
 * with the PC that gave or took the item changes (`handoffsDue`). `joined/<id>/handoffs.json`
 * keeps what was done here, so each is done once, whenever this Trifold next hears of it.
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
          done.current = { campaignId, keys: new Set(keys) };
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
      if (!character?.sheet) continue;
      change(character.id, { sheet: sheetAfterHandoff(character.sheet, h, ulid()) });
      changed.add(character.id);
    }
    for (const id of changed) void flush(id);
    void window.trifold.joined
      .noteHandoffs(
        campaignId,
        due.map((h) => h.key),
      )
      .catch((err: unknown) => {
        void window.trifold.app
          .reportError('items in messages', `could not note what was done: ${errorMessage(err)}`)
          .catch(() => undefined);
      });
  }, [talk, characters, pairings, loaded, ready, campaignId, change, flush]);
}
