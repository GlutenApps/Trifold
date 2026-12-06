import { useEffect, useState } from 'react';
import { characterLine, openedAgo } from '@trifold/rules';
import { useCharacterStore } from '../../stores/characterStore';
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
      {characters.length > 0 && (
        <div className="campaign-grid" role="list" aria-label="Characters">
          {characters.map((c) => (
            <div key={c.id} role="listitem" className="character-row" data-testid="character-row">
              <LibraryCard
                name={c.name}
                when={`updated ${openedAgo(c.updatedAt)}`}
                detail={
                  <>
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
