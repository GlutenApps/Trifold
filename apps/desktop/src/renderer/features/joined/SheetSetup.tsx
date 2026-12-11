import { useState } from 'react';
import { normalizeKey, pickableCharacters } from '@trifold/rules';
import { useJoinedStore } from '../../stores/joinedStore';
import {
  LinkFromLibrary,
  NewLinkedCharacter,
  useLibraryCharacters,
  useTakenCharacters,
} from './CharacterLink';

/**
 * Setting up a character at the table (ADR 0078). Holding a PC with no sheet linked, the player
 * is asked for one on the VTT tab: a character of their Library (one named like the PC first),
 * a new one built or imported from a PDF with the PC's name, or not now. Holding nothing, the
 * same choices make the character they bring: a table that adds characters itself (ADR 0093) adds
 * it at once, and an older one waits for the player to ask the GM to add it.
 *
 * Linking sends the sheet's numbers to the GM's card, where they apply (ADR 0071, ADR 0093),
 * and the sheet itself to read on the PC card (ADR 0078); nothing else is needed from the player.
 */
export function SheetSetup({
  pcId = null,
  pcName,
  onNotNow,
  adds = false,
}: {
  /** The PC held whose sheet this sets up; null (or absent) for the character brought. */
  pcId?: string | null;
  /** The PC held; absent while the player holds nothing and brings a new character. */
  pcName?: string;
  onNotNow?(): void;
  /** Bringing one to a table that adds characters itself (ADR 0093): no asking the GM. */
  adds?: boolean;
}) {
  const { characters, loaded } = useLibraryCharacters();
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  const [making, setMaking] = useState<'guided' | 'pdf' | null>(null);
  // One already the sheet for another PC held here is not offered by name (ADR 0091).
  const taken = useTakenCharacters(pcId);
  const match = pcName
    ? pickableCharacters(characters).find(
        (c) => normalizeKey(c.name) === normalizeKey(pcName) && !taken.has(c.id) && !c.dead,
      )
    : undefined;

  if (making) {
    return (
      <div className="sheet-setup" data-testid="sheet-setup">
        <NewLinkedCharacter
          pcId={pcId}
          initialName={pcName ?? ''}
          initialStart={making}
          onClose={() => setMaking(null)}
        />
      </div>
    );
  }

  const title = pcName ? `Your sheet for ${pcName}` : 'Bringing a new character?';
  return (
    <section className="card sheet-setup" data-testid="sheet-setup" aria-label={title}>
      <h3>{title}</h3>
      <p className="muted small">
        {pcName
          ? 'Your GM’s card holds only the numbers the table needs. Link your character sheet to read it and roll from it here; its numbers go to your GM’s card, and your GM can read it.'
          : adds
            ? 'Link a character from your Library, or make one: it joins the party, and your GM is told.'
            : 'Link a character from your Library, or make one, then ask your GM to add it to the party.'}
      </p>
      <div className="row sheet-setup-choices">
        {match && (
          <button
            type="button"
            className="btn primary"
            onClick={() => void linkCharacter(pcId, match.id)}
          >
            Use {match.name}
          </button>
        )}
        {loaded && characters.length > 0 && (
          <LinkFromLibrary
            pcId={pcId}
            characters={characters}
            label="Use a character from your Library"
            placeholder={match ? 'Another from your Library…' : 'From your Library…'}
          />
        )}
        <button
          type="button"
          className={`btn${match ? '' : ' primary'}`}
          onClick={() => setMaking('guided')}
        >
          Build one
        </button>
        <button type="button" className="btn" onClick={() => setMaking('pdf')}>
          Import from PDF
        </button>
        {onNotNow && (
          <button type="button" className="btn" onClick={onNotNow}>
            Not now
          </button>
        )}
      </div>
    </section>
  );
}
