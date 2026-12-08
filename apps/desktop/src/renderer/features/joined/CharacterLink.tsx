import { useEffect, useState } from 'react';
import type { Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { useShellStore } from '../../stores/shellStore';
import { pickableCharacters, pickLabel } from '@trifold/rules';
import { campaignLabel } from '../../format';
import { NewCharacterPanel } from '../character/NewCharacterPanel';
import { usePlayerTable, usePlayerTableIfAny } from './PlayerTable';

/**
 * Which of the player's characters is the sheet for a PC held in this joined campaign
 * (docs/PLAYER-MODE.md, "My characters and Sheets"; ADR 0069, ADR 0091): with none, **Link a
 * character** from the Library or **New character**, which makes one and opens it in Sheets to
 * fill in; with one, its name and Unlink. Each PC held has its own; the pairing with no PC is the
 * character for the next PC held. Pairings are kept in `joined.json`; the characters stay in the
 * Library.
 */

/** Brings Sheets forward on the player's sheet, reading or editing. */
export function openSheet(edit: boolean): void {
  useCharacterStore.getState().setEditingSheet(edit);
  useShellStore.getState().openMajor('sheets');
}

/** The Library's characters, loading them once. */
export function useLibraryCharacters() {
  const characters = useCharacterStore((s) => s.characters);
  const loaded = useCharacterStore((s) => s.loaded);
  const load = useCharacterStore((s) => s.load);
  useEffect(() => {
    if (!loaded) void load();
  }, [loaded, load]);
  return { characters, loaded };
}

/**
 * The character paired with a PC held in the open joined campaign, or with the next PC it holds
 * (`pcId` null), loading the Library's characters once (ADR 0091).
 */
export function usePairedCharacter(pcId: string | null) {
  const characterId = useJoinedStore(
    (s) => s.current?.sheets.find((p) => p.pcId === pcId)?.characterId ?? null,
  );
  const { characters, loaded } = useLibraryCharacters();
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
  pcId,
  initialName,
  initialStart,
  onClose,
}: {
  /** The PC it is for, or null for the next PC held. */
  pcId: string | null;
  /** The name to start with: the PC the player holds. */
  initialName?: string;
  /** A start already chosen. */
  initialStart?: 'guided' | 'pdf';
  onClose(): void;
}) {
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  return (
    <NewCharacterPanel
      forJoined={{ pcId }}
      {...(initialName === undefined ? {} : { initialName })}
      {...(initialStart === undefined ? {} : { initialStart })}
      onCreated={(made) => {
        void linkCharacter(pcId, made.id).then(() => openSheet(true));
      }}
      onGuided={() => openSheet(false)}
      onClose={onClose}
    />
  );
}

/**
 * The characters paired with a PC this Library holds now, other than `pcId` (ADR 0091): they are
 * not offered for another PC. One paired with a PC released stays on offer, and picking it moves
 * its pairing.
 */
export function useTakenCharacters(pcId: string | null): Set<string> {
  const table = usePlayerTableIfAny();
  const sheets = useJoinedStore((s) => s.current?.sheets);
  const mine =
    (table?.conn.link === 'open' ? table.conn.view?.mine : undefined) ??
    table?.last?.view.mine ??
    [];
  const held = new Set(mine.flatMap((c) => (c.kind === 'pc' ? [c.id] : [])));
  return new Set(
    (sheets ?? []).flatMap((p) =>
      p.pcId !== pcId && p.pcId !== null && held.has(p.pcId) ? [p.characterId] : [],
    ),
  );
}

/**
 * The Library's characters in a list: picking one pairs it with the PC (ADR 0091). This
 * campaign's characters come first; one in another campaign says so, and picking it moves it
 * here. One already the sheet for another PC held here is left out.
 */
export function LinkFromLibrary({
  pcId,
  characters,
  label,
  placeholder,
  disabled = false,
}: {
  /** The PC it is for, or null for the next PC held. */
  pcId: string | null;
  characters: readonly Character[];
  /** The list's accessible name. */
  label: string;
  /** What the list reads before one is picked. */
  placeholder: string;
  disabled?: boolean;
}) {
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  const current = useJoinedStore((s) => s.current);
  const campaignId = current?.campaignId;
  const taken = useTakenCharacters(pcId);
  // No archived characters, and the dead last with their mark (ADR 0091).
  const free = pickableCharacters(characters).filter((c) => !taken.has(c.id));
  const here = free.filter((c) => c.campaign?.campaignId === campaignId);
  const rest = free.filter((c) => c.campaign?.campaignId !== campaignId);
  const option = (c: Character) => (
    <option key={c.id} value={c.id}>
      {c.campaign && c.campaign.campaignId !== campaignId
        ? `${pickLabel(c)} (in ${campaignLabel(c.campaign.name)}: moves here)`
        : pickLabel(c)}
    </option>
  );
  return (
    <select
      aria-label={label}
      value=""
      disabled={disabled || free.length === 0}
      onChange={(e) => {
        if (e.target.value) void linkCharacter(pcId, e.target.value);
      }}
    >
      <option value="">{placeholder}</option>
      {here.length > 0 && rest.length > 0 ? (
        <>
          <optgroup label="In this campaign">{here.map(option)}</optgroup>
          <optgroup label="Elsewhere in your Library">{rest.map(option)}</optgroup>
        </>
      ) : (
        [...here, ...rest].map(option)
      )}
    </select>
  );
}

export function CharacterLink({
  pcId,
  pcName,
}: {
  /** The PC held, or null for the next PC this Library holds. */
  pcId: string | null;
  /** The PC's name, when the player holds more than one and the row needs to say whose. */
  pcName?: string;
}) {
  const { characterId, character, characters, loaded } = usePairedCharacter(pcId);
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  const [making, setMaking] = useState(false);
  // The GM's answer to the sheet's numbers (ADR 0071), sent by main when they change; a table
  // that names the PC answers for that PC alone (ADR 0091).
  const sheetAnswer = usePlayerTable().conn.sheetAnswer;
  const answer =
    sheetAnswer && (!sheetAnswer.creatureId || sheetAnswer.creatureId === pcId)
      ? sheetAnswer
      : null;
  const whose = pcName ? `${pcName}’s sheet` : 'Your sheet';

  if (characterId && character) {
    return (
      <div className="row character-link" data-testid="character-link">
        <span className="muted small grow">
          {whose}: <strong>{character.name}</strong>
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
          aria-label={pcName ? `Unlink ${character.name} from ${pcName}` : undefined}
          title="Unlink: the character stays in your Library, in no campaign"
          onClick={() => {
            // Out of the campaign too (ADR 0093): a character in it is brought to the table. The
            // pairing goes first, or the Library would move it back into the campaign it is in.
            void linkCharacter(pcId, null).then(() =>
              useCharacterStore.getState().change(character.id, { campaign: undefined }),
            );
          }}
        >
          Unlink
        </button>
      </div>
    );
  }

  if (making) {
    return <NewLinkedCharacter pcId={pcId} onClose={() => setMaking(false)} />;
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
          pcId={pcId}
          characters={characters}
          label={pcName ? `Link a character to ${pcName}` : 'Link a character'}
          placeholder={
            characters.length === 0 ? 'No characters in your Library' : 'Link a character…'
          }
          disabled={characters.length === 0}
        />
        <button
          type="button"
          className="btn"
          aria-label={pcName ? `New character for ${pcName}` : undefined}
          onClick={() => setMaking(true)}
        >
          New character
        </button>
      </div>
    </div>
  );
}
