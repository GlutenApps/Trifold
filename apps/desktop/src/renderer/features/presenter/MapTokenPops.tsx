import { useState } from 'react';
import type { CompendiumRow } from '@trifold/api';
import { errorMessage, type NPC, type PCCard, type Token } from '@trifold/schema';
import { useCompendiumSearch } from '../compendium/useCompendiumSearch';
import { Icon } from '../shell/icons';
import { MapPop } from './MapPop';
import { partyOnMap } from './mapFight';

/**
 * The map tool strip's token pop-ups (DESIGN.md §6.5): the party, and NPCs, creatures and
 * markers. Each is its button and its pop-up; MapEditor says which one is open and places what
 * is picked.
 */

/** What every pop-up here is told by the tool strip. */
interface PopProps {
  open: boolean;
  onToggle(): void;
  onClose(): void;
  /** Lit while its pop-up is open or the map is placing what it picked. */
  on: boolean;
}

export function PartyPop({
  open,
  onToggle,
  onClose,
  on,
  pcs,
  tokens,
  onPlaceParty,
  onPlacePc,
}: PopProps & {
  pcs: readonly PCCard[];
  tokens: readonly Token[];
  onPlaceParty(): void;
  onPlacePc(pc: PCCard): void;
}) {
  return (
    <MapPop
      open={open}
      onClose={onClose}
      label="Place player characters"
      side="right"
      trigger={
        <button
          type="button"
          className={`chrome-btn${on ? ' on' : ''}`}
          aria-label="Add player characters"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Add player characters: the whole party or one at a time"
          onClick={onToggle}
        >
          <Icon name="party" />
        </button>
      }
    >
      <h3>Player characters</h3>
      <button
        type="button"
        className="btn primary"
        disabled={pcs.length === 0}
        title="Click the map to drop the party there"
        onClick={onPlaceParty}
      >
        Place whole party
      </button>
      {pcs.length === 0 ? (
        <p className="muted small">No player characters in this campaign.</p>
      ) : (
        <ul className="picker-list">
          {pcs.map((pc) => {
            const verb = partyOnMap(tokens).has(pc.id) ? 'Move' : 'Place';
            return (
              <li key={pc.id}>
                <span>
                  {pc.name} {verb === 'Move' && <span className="muted small">on map</span>}
                </span>
                <button
                  type="button"
                  className="chrome-btn xs"
                  aria-label={`${verb} ${pc.name}`}
                  title={verb === 'Move' ? 'Move: click the map' : 'Place: click the map'}
                  onClick={() => onPlacePc(pc)}
                >
                  <Icon name={verb === 'Move' ? 'hand' : 'plus'} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </MapPop>
  );
}

/** The campaign's NPCs, a compendium creature search, and a plain marker. */
export function CreaturePop({
  open,
  onToggle,
  onClose,
  on,
  npcs,
  tokens,
  onPlaceNpc,
  onPlaceCreature,
  onPlaceMarker,
  onError,
}: PopProps & {
  npcs: readonly NPC[];
  tokens: readonly Token[];
  onPlaceNpc(npc: NPC): void;
  onPlaceCreature(row: CompendiumRow): void;
  onPlaceMarker(): void;
  /** A search that failed, said in words. */
  onError(message: string): void;
}) {
  // The search box keeps its text while the pop-up is closed: it lives out here, not inside.
  const [query, setQuery] = useState('');
  // Creature search for placing tokens.
  const rows = useCompendiumSearch('monster', query, {
    limit: 8,
    collapse: false,
    asTyped: true,
    onError: (err) => onError(`Could not search the compendium: ${errorMessage(err)}`),
  });
  return (
    <MapPop
      open={open}
      onClose={onClose}
      label="Place a creature"
      side="right"
      trigger={
        <button
          type="button"
          className={`chrome-btn${on ? ' on' : ''}`}
          aria-label="Add creature or marker"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Add an NPC, a creature or a marker token"
          onClick={onToggle}
        >
          <Icon name="paw" />
        </button>
      }
    >
      {npcs.length > 0 && (
        <>
          <h3>NPCs</h3>
          <ul className="picker-list" aria-label="Campaign NPCs">
            {npcs.map((npc) => {
              const onMap = tokens.some((t) => t.ref.kind === 'npc' && t.ref.npcId === npc.id);
              const verb = onMap ? 'Move' : 'Place';
              return (
                <li key={npc.id}>
                  <span>
                    {npc.name}{' '}
                    <span className="muted small">
                      {onMap ? 'on map' : npc.isAlive ? npc.role : 'dead'}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="chrome-btn xs"
                    aria-label={`${verb} ${npc.name}`}
                    title={onMap ? 'Move: click the map' : 'Place: click the map'}
                    onClick={() => onPlaceNpc(npc)}
                  >
                    <Icon name={onMap ? 'hand' : 'plus'} />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <h3>Creatures</h3>
      <input
        type="text"
        aria-label="Find creature to place"
        placeholder="Find a creature…"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {rows.length > 0 && (
        <ul className="picker-list">
          {rows.map((row) => (
            <li key={row.id}>
              <span>
                {row.displayName}{' '}
                <span className="muted small">{row.cr ? `CR ${row.cr}` : ''}</span>
              </span>
              <button
                type="button"
                className="chrome-btn xs"
                aria-label={`Place ${row.displayName}`}
                title="Place: click the map"
                onClick={() => onPlaceCreature(row)}
              >
                <Icon name="plus" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        className="btn"
        title="A plain disc for objects, traps and notes"
        onClick={onPlaceMarker}
      >
        Place marker token
      </button>
    </MapPop>
  );
}
