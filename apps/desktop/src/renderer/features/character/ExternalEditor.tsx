import type { ReactNode } from 'react';
import type { Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { ExternalForm } from './ExternalForm';
import { FormsSection } from './Forms';

/**
 * An External character being changed (ADR 0068): its picture and name on one line, then its
 * table numbers and its forms. The line ends with the rules it is played under where `rules` is
 * set (Library › Characters and the player console's Sheets tab) and with Done where `onDone` is
 * given (the Sheets tab); `headClass` is that line's class, which the two places lay out
 * differently.
 */
export function ExternalEditor({
  character,
  picture,
  headClass,
  rules = false,
  onDone,
}: {
  character: Character;
  picture: ReactNode;
  headClass: string;
  rules?: boolean;
  onDone?: () => void;
}) {
  const change = useCharacterStore((s) => s.change);
  const id = character.id;
  return (
    <>
      <div className={headClass}>
        {picture}
        <input
          type="text"
          className="grow character-name"
          aria-label="Character name"
          maxLength={80}
          value={character.name}
          onChange={(e) => change(id, { name: e.target.value })}
        />
        {rules && (
          <select
            aria-label="Rules"
            value={character.edition}
            title="The rules this character is played under"
            onChange={(e) => change(id, { edition: e.target.value as Character['edition'] })}
          >
            <option value="2024">2024 rules</option>
            <option value="2014">Legacy rules</option>
          </select>
        )}
        {onDone && (
          <button type="button" className="btn primary" onClick={onDone}>
            Done
          </button>
        )}
      </div>
      <ExternalForm character={character} />
      <FormsSection character={character} />
    </>
  );
}
