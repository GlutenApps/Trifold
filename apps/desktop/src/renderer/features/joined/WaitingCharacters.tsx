import { useState } from 'react';
import { pickableCharacters, pickLabel } from '@trifold/rules';
import { useJoinedStore } from '../../stores/joinedStore';
import { campaignLabel } from '../../format';
import { Icon } from '../shell/icons';
import { InlineConfirm } from '../shell/InlineConfirm';
import { NewLinkedCharacter, useLibraryCharacters } from './CharacterLink';
import { usePlayerTable } from './PlayerTable';

/**
 * The characters in this campaign still waiting for their card (ADR 0093), under the ones at the
 * table in My characters, and Add a character: offline too, a character added here or moved into
 * the campaign in the Library joins the table at the next connection, or at once when connected.
 * One waiting can be taken back out before it gets there; it stays in the Library.
 */
export function WaitingCharacters() {
  const { conn } = usePlayerTable();
  const sheets = useJoinedStore((s) => s.current?.sheets);
  const removeCharacter = useJoinedStore((s) => s.removeCharacter);
  const { characters } = useLibraryCharacters();
  const [removing, setRemoving] = useState<string | null>(null);
  const waiting = (sheets ?? []).flatMap((p) => {
    const c = p.pcId === null ? characters.find((x) => x.id === p.characterId) : undefined;
    return c ? [c] : [];
  });
  if (!waiting.length) return null;
  const when =
    conn.link !== 'open'
      ? 'Joins the table when you next connect.'
      : conn.addsCharacters
        ? 'Joining the table…'
        : 'Ask your GM to add them on the VTT tab.';
  return (
    <ul className="my-characters-list" aria-label="Waiting to join the table">
      {waiting.map((c) => (
        <li key={c.id} className="entity-row my-character" data-testid="waiting-character">
          <div className="row">
            <strong className="my-character-last">{c.name}</strong>
            <span className="muted small">{when}</span>
            <span className="spacer" />
            {removing === c.id ? (
              <InlineConfirm
                name={c.name}
                verb="Remove"
                question={`Take ${c.name} out of this campaign? They stay in your Library.`}
                onConfirm={() => {
                  setRemoving(null);
                  void removeCharacter(c.id);
                }}
                onKeep={() => setRemoving(null)}
              />
            ) : (
              <span className="row-actions">
                <button
                  type="button"
                  className="chrome-btn xs danger"
                  aria-label={`Remove ${c.name} from this campaign`}
                  title="Remove from this campaign"
                  onClick={() => setRemoving(c.id)}
                >
                  <Icon name="trash" />
                </button>
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Add a character (ADR 0093): one of the Library's characters not in this campaign yet, or a new
 * one. It waits for its card, offline too, and joins the table at the next connection.
 */
export function AddCharacter() {
  const current = useJoinedStore((s) => s.current);
  const linkCharacter = useJoinedStore((s) => s.linkCharacter);
  const { characters } = useLibraryCharacters();
  const [making, setMaking] = useState(false);
  if (making) return <NewLinkedCharacter pcId={null} onClose={() => setMaking(false)} />;
  const paired = new Set((current?.sheets ?? []).map((p) => p.characterId));
  const free = pickableCharacters(characters).filter((c) => !paired.has(c.id));
  return (
    <div className="row add-character" data-testid="add-character">
      <select
        aria-label="Add a character"
        value=""
        disabled={free.length === 0}
        onChange={(e) => {
          if (e.target.value) void linkCharacter(null, e.target.value);
        }}
      >
        <option value="">
          {free.length === 0 ? 'No other characters in your Library' : 'Add a character…'}
        </option>
        {free.map((c) => (
          <option key={c.id} value={c.id}>
            {c.campaign && c.campaign.campaignId !== current?.campaignId
              ? `${pickLabel(c)} (in ${campaignLabel(c.campaign.name)}: moves here)`
              : pickLabel(c)}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn"
        aria-label="New character to add"
        onClick={() => setMaking(true)}
      >
        New character
      </button>
    </div>
  );
}

/**
 * Remove from this campaign on a PC's row (ADR 0093), for the character paired with it: the
 * character goes to No campaign, and the table hears it at once or at the next connection, when
 * its PC leaves the party. The character stays in the Library.
 */
export function LeaveCampaign({ pcId }: { pcId: string }) {
  const current = useJoinedStore((s) => s.current);
  const removeCharacter = useJoinedStore((s) => s.removeCharacter);
  const { characters } = useLibraryCharacters();
  const [asking, setAsking] = useState(false);
  const pairing = current?.sheets.find((p) => p.pcId === pcId);
  const character = pairing && characters.find((c) => c.id === pairing.characterId);
  if (!current || !pairing || !character || pairing.leaving) return null;
  if (asking) {
    return (
      <InlineConfirm
        name={character.name}
        verb="Remove"
        question={`Take ${character.name} out of ${campaignLabel(current.campaignName)}? They leave the party and stay in your Library.`}
        onConfirm={() => {
          setAsking(false);
          void removeCharacter(character.id);
        }}
        onKeep={() => setAsking(false)}
      />
    );
  }
  return (
    <span className="row-actions">
      <button
        type="button"
        className="chrome-btn xs danger"
        aria-label={`Remove ${character.name} from this campaign`}
        title="Remove from this campaign"
        onClick={() => setAsking(true)}
      >
        <Icon name="trash" />
      </button>
    </span>
  );
}

/** A PC whose character the player took out of the campaign, until the table has heard. */
export function LeavingNote({ pcId }: { pcId: string }) {
  const { conn } = usePlayerTable();
  const leaving = useJoinedStore((s) => !!s.current?.sheets.find((p) => p.pcId === pcId)?.leaving);
  if (!leaving) return null;
  return (
    <span className="muted small" role="status" data-testid="leaving-note">
      {conn.link !== 'open'
        ? 'Leaves the table when you next connect.'
        : conn.addsCharacters
          ? 'Leaving the table…'
          : 'Your GM’s Trifold can’t take characters out: ask your GM to.'}
    </span>
  );
}
