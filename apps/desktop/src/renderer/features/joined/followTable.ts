import { useEffect, useMemo, useRef } from 'react';
import { followTable } from '@trifold/rules';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { useLibraryCharacters } from './CharacterLink';

/**
 * Each paired character follows the table it is at (ADR 0090, ADR 0091): while connected and
 * holding its PC, the table's HP, temporary HP and conditions are copied into the character's
 * `sheet.status`, so the Library sheet shows afterwards what the session left. A status changed
 * away from the table is not overwritten while it waits for the GM's answer; once the GM answers
 * for that PC, accepted or not, the sheet takes the card's values and follows from there. A table
 * that does not name the PC in its answer answers for every PC held.
 */
export function useFollowTable(conn: Connection): void {
  const { characters } = useLibraryCharacters();
  const sheets = useJoinedStore((s) => s.current?.sheets);
  const change = useCharacterStore((s) => s.change);
  const view = conn.link === 'open' ? conn.view : null;
  const pcs = useMemo(() => view?.mine.filter((c) => c.kind === 'pc') ?? [], [view?.mine]);
  const answer = conn.sheetAnswer;
  const answered = useRef(answer?.at);

  useEffect(() => {
    let served = false;
    for (const pc of pcs) {
      const characterId = sheets?.find((p) => p.pcId === pc.id)?.characterId;
      const character = characters.find((c) => c.id === characterId);
      if (character?.kind !== 'trifold' || !character.sheet) continue;
      served = true;
      // An answer is taken up only once there is a character and a PC to take it to.
      const fresh =
        !!answer &&
        answer.at !== answered.current &&
        (!answer.creatureId || answer.creatureId === pc.id);
      const sheet = character.sheet;
      // Offered and not answered yet: the table's values are older than the sheet's.
      if (sheet.status?.changedAway && !fresh) continue;
      const next = followTable(sheet, { hp: pc.hp, conditions: pc.conditions });
      if (next) change(character.id, { sheet: next });
    }
    if (served) answered.current = answer?.at;
  }, [pcs, sheets, characters, answer, change]);
}
