import { useEffect, useRef } from 'react';
import { concentrationAfterHit, tableHit, type HitPoints } from '@trifold/rules';
import { useCharacterStore } from '../../stores/characterStore';
import { useConcentrationCalls } from '../../stores/concentrationCallStore';
import { useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { useLibraryCharacters } from './CharacterLink';

/**
 * Concentration at the table (ADR 0083): while connected, each paired character's PC
 * is watched in the table's view. Damage the table records while the sheet concentrates puts the
 * Constitution save's DC on the sheet until it is rolled, and dropping to 0 HP ends
 * concentration, as on the Library sheet (ADR 0090). The first view after connecting is where
 * it starts: what happened while apart prompts nothing.
 */
export function useTableConcentration(conn: Connection): void {
  const { characters } = useLibraryCharacters();
  const current = useJoinedStore((s) => s.current);
  const change = useCharacterStore((s) => s.change);
  const view = conn.link === 'open' ? conn.view : null;
  /** Each PC's HP in the last view seen on this connection. */
  const seen = useRef(new Map<string, HitPoints>());

  useEffect(() => {
    if (conn.link !== 'open') seen.current.clear();
  }, [conn.link]);

  useEffect(() => {
    if (!view || !current) return;
    for (const pc of view.mine) {
      if (pc.kind !== 'pc' || !pc.hp) continue;
      const before = seen.current.get(pc.id);
      seen.current.set(pc.id, pc.hp);
      const hit = tableHit(before, pc.hp);
      if (!hit) continue;
      const pairing = current.sheets.find((p) => p.pcId === pc.id && !p.leaving);
      const character = characters.find((c) => c.id === pairing?.characterId);
      if (!character?.sheet) continue;
      const after = concentrationAfterHit(character.sheet, hit, character.edition);
      if (!after) continue;
      if ('ended' in after) {
        change(character.id, { sheet: after.sheet });
        useConcentrationCalls.getState().call(character.id, { ended: after.ended });
      } else {
        useConcentrationCalls
          .getState()
          .call(character.id, { dc: after.dc, for: character.sheet.concentrating?.name });
      }
    }
  }, [view, current, characters, change]);
}
