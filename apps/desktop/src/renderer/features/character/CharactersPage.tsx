import { useEffect, useMemo, useState } from 'react';
import {
  campaignOptions,
  characterFilterIsOn,
  characterLine,
  FILTER_FROM,
  livingFirst,
  matchesCharacterFilter,
  NO_CAMPAIGN,
  NO_CHARACTER_FILTER,
  openedAgo,
  type CharacterFilter,
} from '@trifold/rules';
import { campaignLabel } from '../../format';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { usePlayerTableIfAny } from '../joined/PlayerTable';
import { useCampaignLists } from './CampaignChoice';
import { ArchiveToggle, CampaignPill, DeadToggle, MarkBadges } from './CharacterMarks';
import { Icon } from '../shell/icons';
import { LibraryCard } from '../library/LibraryCard';
import { CharacterEditor, DeleteCharacterConfirm } from './CharacterEditor';
import { CharacterPicture } from './CharacterPicture';
import { BuildingCharacter } from './BuildingCharacter';
import { CharacterSaveError } from './CharacterSaveError';
import { NewCharacterPanel } from './NewCharacterPanel';

/**
 * Library › Characters (docs/PLAYER-MODE.md, Part 3; ADR 0068): the player's characters, shared
 * by every campaign they join. New character makes an External character (the sheet kept in
 * another app, the table's numbers entered here) or a Trifold character (the sheet here, its
 * numbers worked out), or imports a character file. A character opens in its editor on this page.
 * Each card leads with the campaign the character is in (ADR 0091); past eight characters a
 * campaign filter and a search sit above the list. The dead sort after the living, and the
 * archived are hidden until Show archived.
 */

export function CharactersPage() {
  const characters = useCharacterStore((s) => s.characters);
  const loaded = useCharacterStore((s) => s.loaded);
  const openId = useCharacterStore((s) => s.openId);
  const load = useCharacterStore((s) => s.load);
  const open = useCharacterStore((s) => s.open);
  const building = useCharacterStore((s) => s.building);
  const exportFile = useCharacterStore((s) => s.exportFile);
  const duplicate = useCharacterStore((s) => s.duplicate);
  const remove = useCharacterStore((s) => s.remove);
  const skipped = useCharacterStore((s) => s.skipped);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  /** Where the last export from a card went, by character. */
  const [exported, setExported] = useState<{ id: string; path: string } | null>(null);
  const [filter, setFilter] = useState<CharacterFilter>(NO_CHARACTER_FILTER);
  const { running, playing } = useCampaignLists();
  const known = useMemo(
    () => new Set([...running.map((c) => c.id), ...playing.map((j) => j.campaignId)]),
    [running, playing],
  );
  const atTable = useAtTable();
  const filterable = characters.length > FILTER_FROM;
  const anyArchived = characters.some((c) => c.archived);
  // The search and the campaign apply only while their row shows; Show archived while any is.
  const applied: CharacterFilter = {
    text: filterable ? filter.text : '',
    campaign: filterable ? filter.campaign : null,
    showArchived: anyArchived && filter.showArchived,
  };
  const shown = livingFirst(characters.filter((c) => matchesCharacterFilter(c, applied)));
  const options = campaignOptions(characters, known);

  useEffect(() => {
    void load();
  }, [load]);

  const current = characters.find((c) => c.id === openId) ?? null;
  if (building && !building.forJoined) {
    return <BuildingCharacter building={building} onMade={(made) => open(made.id)} />;
  }
  if (current) return <CharacterEditor character={current} onBack={() => open(null)} />;

  return (
    <section className="characters-page" data-testid="characters-page">
      <div className="row">
        <h1>Characters</h1>
        <span className="spacer" />
        <button
          type="button"
          className={`btn primary${adding ? ' on' : ''}`}
          aria-expanded={adding}
          onClick={() => setAdding((v) => !v)}
        >
          <Icon name="plus" />
          New character
        </button>
      </div>
      <CharacterSaveError />
      {adding && <NewCharacterPanel onClose={() => setAdding(false)} />}
      <SkippedNotice newer={skipped.newer} unreadable={skipped.unreadable} />
      {loaded && characters.length === 0 && !skipped.newer && !skipped.unreadable && !adding && (
        <p className="muted">No characters yet. Press New character to make one.</p>
      )}
      {(filterable || anyArchived) && (
        <div className="row character-filters" role="group" aria-label="Filter characters">
          {filterable && (
            <>
              <input
                type="search"
                className="grow"
                aria-label="Find a character"
                placeholder="Find by name"
                value={filter.text}
                onChange={(e) => setFilter({ ...filter, text: e.target.value })}
              />
              <select
                aria-label="Campaign"
                value={filter.campaign ?? '*'}
                onChange={(e) =>
                  setFilter({ ...filter, campaign: e.target.value === '*' ? null : e.target.value })
                }
              >
                <option value="*">All campaigns</option>
                {options.map((o) => (
                  <option key={o.value || 'none'} value={o.value}>
                    {o.value === NO_CAMPAIGN
                      ? `No campaign (${o.count})`
                      : `${campaignLabel(o.name)}${o.missing ? ' (not in this Library)' : ''} (${o.count})`}
                  </option>
                ))}
              </select>
            </>
          )}
          {anyArchived && (
            <label className="check">
              <input
                type="checkbox"
                checked={filter.showArchived}
                onChange={(e) => setFilter({ ...filter, showArchived: e.target.checked })}
              />
              Show archived
            </label>
          )}
          {characterFilterIsOn(applied) && (
            <>
              <span className="muted small" role="status">
                {shown.length} of{' '}
                {characters.filter((c) => applied.showArchived || !c.archived).length}
              </span>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  setFilter({ ...NO_CHARACTER_FILTER, showArchived: filter.showArchived })
                }
              >
                Clear filters
              </button>
            </>
          )}
        </div>
      )}
      {characters.length > 0 && shown.length === 0 && (
        <p className="muted" role="status">
          No characters match.
        </p>
      )}
      {shown.length > 0 && (
        <div className="campaign-grid" role="list" aria-label="Characters">
          {shown.map((c) => (
            <div key={c.id} role="listitem" className="character-row" data-testid="character-row">
              <LibraryCard
                name={c.name}
                when={`updated ${openedAgo(c.updatedAt)}`}
                live={atTable.has(c.id)}
                detail={
                  <>
                    <CampaignPill
                      campaign={c.campaign}
                      missing={!!c.campaign && !known.has(c.campaign.campaignId)}
                      atTableAs={atTable.get(c.id)}
                    />
                    <MarkBadges character={c} />
                    <span>{characterLine(c)}</span>
                    <span className="badge">{c.kind === 'external' ? 'External' : 'Trifold'}</span>
                    <span className="badge">{c.edition === '2014' ? 'Legacy' : '2024'}</span>
                  </>
                }
                picture={<CharacterPicture character={c} />}
                actions={
                  <button
                    type="button"
                    className="btn primary"
                    aria-label={`Open ${c.name}`}
                    onClick={() => open(c.id)}
                  >
                    Open
                  </button>
                }
                tools={
                  <>
                    <DeadToggle character={c} />
                    <ArchiveToggle character={c} />
                    <button
                      type="button"
                      className="chrome-btn"
                      title="Export: save a copy as a file"
                      aria-label={`Export ${c.name}…`}
                      onClick={() =>
                        void exportFile(c.id).then(
                          (path) => path && setExported({ id: c.id, path }),
                        )
                      }
                    >
                      <Icon name="export" />
                    </button>
                    <button
                      type="button"
                      className="chrome-btn"
                      title="Duplicate: a copy in this Library"
                      aria-label={`Duplicate ${c.name}`}
                      onClick={() => void duplicate(c.id)}
                    >
                      <Icon name="duplicate" />
                    </button>
                    {deleting !== c.id && (
                      <button
                        type="button"
                        className="chrome-btn danger"
                        title="Delete character…"
                        aria-label={`Delete ${c.name}…`}
                        onClick={() => setDeleting(c.id)}
                      >
                        <Icon name="trash" />
                      </button>
                    )}
                  </>
                }
              >
                {exported?.id === c.id && (
                  <p className="muted small" role="status" data-testid="character-exported">
                    Saved a copy to {exported.path}.
                  </p>
                )}
                {deleting === c.id && (
                  <DeleteCharacterConfirm
                    character={c}
                    onDelete={() => {
                      setDeleting(null);
                      void remove(c.id);
                    }}
                    onCancel={() => setDeleting(null)}
                  />
                )}
              </LibraryCard>
            </div>
          ))}
        </div>
      )}
      <p className="muted small">
        Your characters, for every campaign you join. A character is yours: the GM gets only the
        numbers the table needs, and only when you offer them.
      </p>
    </section>
  );
}

/**
 * The characters that are the sheet for a PC held at the open joined campaign's connected table,
 * with that PC's name (ADR 0091).
 */
function useAtTable(): Map<string, string> {
  const table = usePlayerTableIfAny();
  const sheets = useJoinedStore((s) => s.current?.sheets);
  const view = table?.conn.link === 'open' ? table.conn.view : null;
  return useMemo(() => {
    const held = new Map<string, string>();
    for (const c of view?.mine ?? []) {
      const characterId = c.kind === 'pc' && sheets?.find((p) => p.pcId === c.id)?.characterId;
      if (characterId) held.set(characterId, c.name);
    }
    return held;
  }, [view?.mine, sheets]);
}

/**
 * Character files the list leaves out, so none goes missing without a word: one saved by a newer
 * Trifold (never read here, so never saved back without what that version added), or one that
 * is damaged. Either stays in the Library folder.
 */
function SkippedNotice({ newer, unreadable }: { newer: number; unreadable: number }) {
  if (!newer && !unreadable) return null;
  const said: string[] = [];
  if (newer === 1) {
    said.push('1 character was saved by a newer version of Trifold and isn’t shown.');
  } else if (newer > 1) {
    said.push(`${newer} characters were saved by a newer version of Trifold and aren’t shown.`);
  }
  if (newer) said.push(`Update Trifold to open ${newer === 1 ? 'it' : 'them'}.`);
  if (unreadable === 1) {
    said.push(
      '1 character file couldn’t be read and isn’t shown. It’s still in the Library folder.',
    );
  } else if (unreadable > 1) {
    said.push(
      `${unreadable} character files couldn’t be read and aren’t shown. They’re still in the Library folder.`,
    );
  }
  return (
    <div className="banner warn" role="status" data-testid="characters-skipped">
      <span>{said.join(' ')}</span>
    </div>
  );
}
