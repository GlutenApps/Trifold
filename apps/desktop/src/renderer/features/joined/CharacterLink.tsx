import { useEffect, useState } from 'react';
import type { Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { useShellStore } from '../../stores/shellStore';
import { NewCharacterPanel } from '../character/NewCharacterPanel';
import { usePlayerTable } from './PlayerTable';

/**
 * Which of the player's characters is linked to this joined campaign (docs/PLAYER-MODE.md, "My
 * characters and Sheets"; ADR 0069): with none, **Link a character** from the Library or
 * **New character**, which makes one and opens it in Sheets to fill in; with one, its name and
 * Unlink. The link is kept in `joined.json`; the character stays in the Library.
 */

/** Brings Sheets forward on the player's sheet, reading or editing. */
export function openSheet(edit: boolean): void {
  useCharacterStore.getState().setEditingSheet(edit);
  useShellStore.getState().openMajor('sheets');
}

/** The open joined campaign's linked character, loading the Library's characters once. */
export function useLinkedCharacter() {
  const characterId = useJoinedStore((s) => s.current?.characterId ?? null);
  const characters = useCharacterStore((s) => s.characters);
  const loaded = useCharacterStore((s) => s.loaded);
  const load = useCharacterStore((s) => s.load);
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  return {
    characterId,
    character: characters.find((c) => c.id === characterId) ?? null,
    characters,
    loaded,
  };
}

/**
 * New character, from a joined campaign: what it makes is linked to the campaign and opened in
 * Sheets to fill in. The guided builder and the PDF import open on the Sheets tab, which links
 * what they make.
 */
export function NewLinkedCharacter({
  initialName,
  initialStart,
  onClose,
}: {
  /** The name to start with: the PC the player holds. */
  initialName?: string;
  /** A start already chosen. */
  initialStart?: 'guided' | 'pdf';
  onClose(): void;
}) {
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  return (
    <NewCharacterPanel
      forJoined
      {...(initialName === undefined ? {} : { initialName })}
      {...(initialStart === undefined ? {} : { initialStart })}
      onCreated={(made) => {
        void linkCharacter(made.id).then(() => openSheet(true));
      }}
      onGuided={() => openSheet(false)}
      onClose={onClose}
    />
  );
}

/** The Library's characters in a list: picking one links it to the joined campaign. */
export function LinkFromLibrary({
  characters,
  label,
  placeholder,
  disabled = false,
}: {
  characters: readonly Character[];
  /** The list's accessible name. */
  label: string;
  /** What the list reads before one is picked. */
  placeholder: string;
  disabled?: boolean;
}) {
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  return (
    <select
      aria-label={label}
      value=""
      disabled={disabled}
      onChange={(e) => {
        if (e.target.value) void linkCharacter(e.target.value);
      }}
    >
      <option value="">{placeholder}</option>
      {characters.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export function CharacterLink() {
  const { characterId, character, characters, loaded } = useLinkedCharacter();
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  const [making, setMaking] = useState(false);
  // The GM's answer to the sheet's numbers (ADR 0071), sent by main when they change.
  const answer = usePlayerTable().conn.sheetAnswer;

  if (characterId && character) {
    return (
      <div className="row character-link" data-testid="character-link">
        <span className="muted small grow">
          Your sheet: <strong>{character.name}</strong>
          {answer && (
            <span role="status" data-testid="sheet-answer">
              {answer.accepted
                ? ' · Your GM took its numbers.'
                : ' · Your GM kept the numbers they have.'}
            </span>
          )}
        </span>
        <button
          type="button"
          className="btn small"
          title="Unlink: the character stays in your Library"
          onClick={() => void linkCharacter(null)}
        >
          Unlink
        </button>
      </div>
    );
  }

  if (making) {
    return <NewLinkedCharacter onClose={() => setMaking(false)} />;
  }

  return (
    <div className="character-link" data-testid="character-link">
      {characterId && loaded && (
        <p className="muted small" role="status">
          The character linked here is no longer in your Library.
        </p>
      )}
      <div className="row">
        <LinkFromLibrary
          characters={characters}
          label="Link a character"
          placeholder={
            characters.length === 0 ? 'No characters in your Library' : 'Link a character…'
          }
          disabled={characters.length === 0}
        />
        <button type="button" className="btn small" onClick={() => setMaking(true)}>
          New character
        </button>
      </div>
    </div>
  );
}
