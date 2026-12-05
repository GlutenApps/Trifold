import { useEffect, useRef, useState } from 'react';
import { classLine } from '@trifold/rules';
import type { Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { usePlayerTableIfAny } from '../joined/PlayerTable';
import { CharacterSaveError } from './CharacterSaveError';
import { Icon } from '../shell/icons';
import { CharacterPicture } from './CharacterPicture';
import { ExternalForm } from './ExternalForm';
import { FormsSection } from './Forms';
import { SheetEditor } from './SheetEditor';
import { SheetView } from './SheetView';

/**
 * One character in Library › Characters (ADR 0068): Back, Export and Delete in a bar above, then
 * its picture leading the header, then a Trifold character's sheet, which Edit turns into its editing state and Done turns back
 * (ADR 0084), or an External character's name, rules and table numbers. Every change is saved a
 * moment after it is made; leaving writes what is pending. A Trifold character is played here
 * too (ADR 0090): it rolls privately, and its HP, conditions and death saves are the sheet's own,
 * except while a connected table holds it.
 */

/** The joined campaign whose connected table holds this character now, or null (ADR 0090). */
function useHeldAt(characterId: string): string | null {
  const table = usePlayerTableIfAny();
  const linked = useJoinedStore((s) => s.current?.characterId ?? null);
  if (!table || linked !== characterId || table.conn.link !== 'open') return null;
  const holds = table.conn.view?.mine.some((c) => c.kind === 'pc') ?? false;
  return holds ? table.campaign.campaignName : null;
}

/** Inline confirm for deleting a character: the player types DELETE, as for a campaign. */
export function DeleteCharacterConfirm({
  character,
  onDelete,
  onCancel,
}: {
  character: Character;
  onDelete(): void;
  onCancel(): void;
}) {
  const [typed, setTyped] = useState('');
  const ready = typed === 'DELETE';
  return (
    <form
      className="campaign-delete"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onDelete();
      }}
    >
      <p className="small">
        Delete <strong>{character.name}</strong> from this Library. Campaigns linked to it keep what
        their GM accepted. Export it first to keep a copy. Type DELETE to confirm.
      </p>
      <div className="row">
        <input
          type="text"
          aria-label={`Type DELETE to delete ${character.name}`}
          placeholder="DELETE"
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
          }}
        />
        <button type="submit" className="btn danger" disabled={!ready}>
          Delete character
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Keep
        </button>
      </div>
    </form>
  );
}

export function CharacterEditor({ character, onBack }: { character: Character; onBack(): void }) {
  const change = useCharacterStore((s) => s.change);
  const flush = useCharacterStore((s) => s.flush);
  const remove = useCharacterStore((s) => s.remove);
  const exportFile = useCharacterStore((s) => s.exportFile);
  const [deleting, setDeleting] = useState(false);
  const [exported, setExported] = useState<string | null>(null);
  const id = character.id;
  const heldAt = useHeldAt(id);
  const sheet = character.kind === 'trifold' ? character.sheet : undefined;
  // A character made by hand opens ready to fill in; one with something on it opens to read.
  const [editing, setEditing] = useState(
    () => !!sheet && !sheet.species && !sheet.background && !classLine(sheet),
  );

  // Made a Trifold character from an External one: open its new sheet ready to fill in.
  const wasKind = useRef(character.kind);
  useEffect(() => {
    if (wasKind.current === 'external' && character.kind === 'trifold') setEditing(true);
    wasKind.current = character.kind;
  }, [character.kind]);

  // The picture leads the sheet's header, as it leads the character's card.
  const picture = <CharacterPicture character={character} size="head" />;

  // Leaving the character writes what is pending.
  useEffect(() => () => void flush(id), [flush, id]);

  return (
    <section className="character-editor" data-testid="character-editor">
      <div className="lib-bar">
        <button type="button" className="btn" aria-label="Back to characters" onClick={onBack}>
          <Icon name="left" />
          Characters
        </button>
        <span className="grow" />
        <span className="icon-toolbar">
          <button
            type="button"
            className="chrome-btn"
            aria-label={`Export ${character.name}`}
            title="Export: save a copy as a file"
            onClick={() => void exportFile(id).then((path) => setExported(path))}
          >
            <Icon name="export" />
          </button>
          <button
            type="button"
            className="chrome-btn danger"
            aria-label={`Delete ${character.name}`}
            title="Delete this character"
            aria-expanded={deleting}
            onClick={() => setDeleting(true)}
          >
            <Icon name="trash" />
          </button>
        </span>
      </div>
      <CharacterSaveError />
      {exported && (
        <p className="muted small" role="status" data-testid="character-exported">
          Saved a copy to {exported}.
        </p>
      )}
      {deleting && (
        <DeleteCharacterConfirm
          character={character}
          onDelete={() => void remove(id)}
          onCancel={() => setDeleting(false)}
        />
      )}
      {character.kind === 'external' || !sheet ? (
        <>
          <div className="character-id-row">
            {picture}
            <input
              type="text"
              className="grow character-name"
              aria-label="Character name"
              maxLength={80}
              value={character.name}
              onChange={(e) => change(id, { name: e.target.value })}
            />
            <select
              aria-label="Rules"
              value={character.edition}
              title="The rules this character is played under"
              onChange={(e) => change(id, { edition: e.target.value as Character['edition'] })}
            >
              <option value="2024">2024 rules</option>
              <option value="2014">Legacy rules</option>
            </select>
          </div>
          <ExternalForm character={character} />
          <FormsSection character={character} />
        </>
      ) : editing ? (
        <SheetEditor
          character={character}
          picture={picture}
          onDone={() => {
            setEditing(false);
            void flush(id);
          }}
        />
      ) : (
        <SheetView
          character={character}
          picture={picture}
          onEdit={() => setEditing(true)}
          // Resources (ADR 0074) are tracked here too: pips, rests and slots save the sheet.
          resources={{ onChange: (next) => change(id, { sheet: next }) }}
          // Played from the Library (ADR 0090): rolls stay on this computer, and HP and
          // conditions are the sheet's own unless a connected table holds the character.
          rolls={{ actor: character.name, private: true }}
          away={{ heldAt }}
        />
      )}
    </section>
  );
}
