import { useEffect, useRef } from 'react';
import { followTable } from '@trifold/rules';
import { useCharacterStore } from '../../stores/characterStore';
import type { Connection } from '../../../playerUi/connection';
import { useLinkedCharacter } from './CharacterLink';

/**
 * The linked character follows the table it is at (ADR 0090): while connected and holding a PC,
 * the table's HP, temporary HP and conditions are copied into the character's `sheet.status`, so
 * the Library sheet shows afterwards what the session left. A status changed away from the table
 * is not overwritten while it waits for the GM's answer; once the GM answers, accepted or not, the
 * sheet takes the card's values and follows from there.
 */
export function useFollowTable(conn: Connection): void {
  const { character } = useLinkedCharacter();
  const change = useCharacterStore((s) => s.change);
  const pc = conn.link === 'open' ? (conn.view?.mine.find((c) => c.kind === 'pc') ?? null) : null;
  const answerAt = conn.sheetAnswer?.at;
  const answered = useRef(answerAt);

  useEffect(() => {
    if (!pc || character?.kind !== 'trifold' || !character.sheet) return;
    // An answer is taken up only once there is a character and a PC to take it to.
    const fresh = answerAt !== undefined && answerAt !== answered.current;
    answered.current = answerAt;
    const sheet = character.sheet;
    // Offered and not answered yet: the table's values are older than the sheet's.
    if (sheet.status?.changedAway && !fresh) return;
    const next = followTable(sheet, { hp: pc.hp, conditions: pc.conditions });
    if (next) change(character.id, { sheet: next });
  }, [pc, character, answerAt, change]);
}
