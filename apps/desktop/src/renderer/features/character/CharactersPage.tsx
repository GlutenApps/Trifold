import { useEffect, useState } from 'react';
import { libraryUrl, type CampaignSummary, type JoinedSummary } from '@trifold/api';
import { openedAgo, tableNumbers } from '@trifold/rules';
import type { Character } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { Icon } from '../shell/icons';
import { CardPicture, LibraryCard } from '../library/LibraryCard';
import { CharacterEditor, DeleteCharacterConfirm } from './CharacterEditor';
import { GuidedBuilder } from './builder/GuidedBuilder';
import { GuidedBuilder2014 } from './builder/GuidedBuilder2014';
import { PdfImport } from './PdfImport';

/**
 * Library › Characters (docs/PLAYER-MODE.md, Part 3; ADR 0068): the player's characters, shared
 * by every campaign they join. New character makes an External character (the sheet kept in
 * another app, the table's numbers entered here) or a Trifold character (the sheet here, its
 * numbers worked out). A character opens in its editor on this page.
 */

/** "Fighter 5 · AC 18 · 44 HP", or what is missing. */
export function characterLine(character: Character): string {
  const n = tableNumbers(character);
  const cls = n.classText || `Level ${n.level}`;
  return `${cls} · AC ${n.ac} · ${n.maxHp} HP`;
}

export function NewCharacterPanel({
  onCreated,
  onGuided,
  onClose,
  forJoined = false,
  initialName = '',
  initialStart = 'guided',
}: {
  onCreated?(character: Character): void;
  /** The guided builder was chosen and opened (docs/BUILDER.md). */
  onGuided?(): void;
  onClose(): void;
  /** Made from a joined campaign: the builder's result is linked to it. */
  forJoined?: boolean;
  /** The name to start with: the PC the player holds, when they set up its sheet (ADR 0078). */
  initialName?: string;
  initialStart?: 'guided' | 'blank' | 'pdf';
}) {
  const create = useCharacterStore((s) => s.create);
  const startBuilding = useCharacterStore((s) => s.startBuilding);
  const [name, setName] = useState(initialName);
  const [kind, setKind] = useState<Character['kind']>('trifold');
  /** How a Trifold character starts (docs/BUILDER.md): guided builder, blank sheet or a PDF. */
  const [start, setStart] = useState<'guided' | 'blank' | 'pdf'>(initialStart);
  /** The guided builder's rules (docs/BUILDER.md): 2024, or 2014 from the SRD 5.1. */
  const [busy, setBusy] = useState(false);
  // For which campaign? (ADR 0086): its Player Character Content is what the builder offers.
  // From a joined campaign it is that campaign, without asking.
  const joinedOpen = useJoinedStore((s) => s.current);
  const gmOpen = useCampaignStore((s) => s.current?.campaign ?? null);
  const [running, setRunning] = useState<CampaignSummary[]>([]);
  const [playing, setPlaying] = useState<JoinedSummary[]>([]);
  useEffect(() => {
    if (forJoined) return;
    let live = true;
    void Promise.all([
      window.trifold.campaigns.list().catch(() => [] as CampaignSummary[]),
      window.trifold.joined.list().catch(() => [] as JoinedSummary[]),
    ]).then(([gm, joined]) => {
      if (!live) return;
      setRunning(gm);
      setPlaying(joined);
    });
    return () => {
      live = false;
    };
  }, [forJoined]);
  const [forId, setForId] = useState(() =>
    forJoined ? (joinedOpen?.campaignId ?? '') : (gmOpen?.id ?? joinedOpen?.campaignId ?? ''),
  );
  /** The guided builder's rules (docs/BUILDER.md): the campaign's, until changed. */
  const [rules, setRules] = useState<Character['edition']>(() =>
    (forJoined || !gmOpen ? joinedOpen?.preferredEdition : gmOpen.preferredEdition) === '2014'
      ? '2014'
      : '2024',
  );
  const builtFor = ((): Character['builtFor'] | null => {
    if (forJoined) {
      return joinedOpen
        ? { campaignId: joinedOpen.campaignId, name: joinedOpen.campaignName }
        : null;
    }
    const joined = playing.find((j) => j.campaignId === forId);
    if (joined) return { campaignId: joined.campaignId, name: joined.campaignName };
    const own = running.find((c) => c.id === forId);
    return own ? { campaignId: own.id, name: own.name } : null;
  })();
  const chooseCampaign = (id: string) => {
    setForId(id);
    const edition =
      playing.find((j) => j.campaignId === id)?.preferredEdition ??
      running.find((c) => c.id === id)?.preferredEdition;
    if (edition) setRules(edition);
  };
  return (
    <form
      className="card campaign-create"
      data-testid="new-character"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (kind === 'trifold' && start === 'pdf') {
          // Import from PDF (ADR 0073): an empty name takes the sheet's.
          startBuilding(name.trim(), forJoined, 'pdf', '2024', builtFor);
          onGuided?.();
          onClose();
          return;
        }
        if (kind === 'trifold' && start === 'guided') {
          startBuilding(name.trim() || 'Unnamed character', forJoined, 'guided', rules, builtFor);
          onGuided?.();
          onClose();
          return;
        }
        setBusy(true);
        void create(kind, name, kind === 'trifold' ? builtFor : null).then((made) => {
          setBusy(false);
          if (made) {
            onCreated?.(made);
            onClose();
          }
        });
      }}
    >
      <div className="campaign-create-way new-character-way">
        <strong>New character</strong>
        <input
          type="text"
          aria-label="Character name"
          placeholder="Name"
          className="wide-input"
          maxLength={80}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <fieldset className="character-kinds">
          <legend className="sr-only">Kind of character</legend>
          <label className="character-kind">
            <input
              type="radio"
              name="character-kind"
              checked={kind === 'external'}
              onChange={() => setKind('external')}
            />
            <span>
              <strong>External character</strong>
              <span className="muted small">
                Your sheet lives in another app. Enter the numbers the table needs, and a link to
                your sheet.
              </span>
            </span>
          </label>
          <label className="character-kind">
            <input
              type="radio"
              name="character-kind"
              checked={kind === 'trifold'}
              onChange={() => setKind('trifold')}
            />
            <span>
              <strong>Trifold character</strong>
              <span className="muted small">
                Your sheet lives here: abilities, skills, attacks, spells and gear. Trifold works
                out the numbers.
              </span>
            </span>
          </label>
        </fieldset>
        {kind === 'trifold' && !forJoined && (
          <label className="field character-campaign">
            For which campaign?
            <select
              aria-label="For which campaign?"
              value={builtFor ? forId : ''}
              onChange={(e) => chooseCampaign(e.target.value)}
            >
              {playing.length > 0 && (
                <optgroup label="Campaigns you play in">
                  {playing.map((j) => (
                    <option key={j.campaignId} value={j.campaignId}>
                      {j.campaignName || 'Unnamed campaign'}
                    </option>
                  ))}
                </optgroup>
              )}
              {running.length > 0 && (
                <optgroup label="Your campaigns, for a pre-generated character">
                  {running.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="">No campaign: build from your whole Library</option>
            </select>
            <span className="muted small">
              The builder offers what the campaign’s Player Character Content allows.
            </span>
          </label>
        )}
        {kind === 'trifold' && (
          <fieldset className="character-kinds character-starts">
            <legend className="small">Start with</legend>
            <label className="character-kind">
              <input
                type="radio"
                name="character-start"
                checked={start === 'guided'}
                onChange={() => setStart('guided')}
              />
              <span>
                <strong>Guided builder</strong>
                <span className="muted small">
                  Choose a class, background, species and ability scores; Trifold fills the sheet
                  in.
                </span>
              </span>
            </label>
            {start === 'guided' && (
              <label className="field inline character-rules">
                Rules
                <select
                  aria-label="Builder rules"
                  value={rules}
                  onChange={(e) => setRules(e.target.value === '2014' ? '2014' : '2024')}
                >
                  <option value="2024">2024 rules</option>
                  <option value="2014">Legacy rules (2014)</option>
                </select>
              </label>
            )}
            <label className="character-kind">
              <input
                type="radio"
                name="character-start"
                checked={start === 'blank'}
                onChange={() => setStart('blank')}
              />
              <span>
                <strong>Blank sheet</strong>
                <span className="muted small">Fill the sheet in yourself.</span>
              </span>
            </label>
            <label className="character-kind">
              <input
                type="radio"
                name="character-start"
                checked={start === 'pdf'}
                onChange={() => setStart('pdf')}
              />
              <span>
                <strong>Import from PDF</strong>
                <span className="muted small">
                  Read a character sheet PDF another app exported, then check it over.
                </span>
              </span>
            </label>
          </fieldset>
        )}
        <div className="row">
          <button type="submit" className="btn primary" disabled={busy}>
            {kind === 'trifold' && start !== 'blank' ? 'Start' : 'Create'}
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </form>
  );
}

export function CharactersPage() {
  const characters = useCharacterStore((s) => s.characters);
  const loaded = useCharacterStore((s) => s.loaded);
  const openId = useCharacterStore((s) => s.openId);
  const error = useCharacterStore((s) => s.error);
  const load = useCharacterStore((s) => s.load);
  const open = useCharacterStore((s) => s.open);
  const importFile = useCharacterStore((s) => s.importFile);
  const clearError = useCharacterStore((s) => s.clearError);
  const building = useCharacterStore((s) => s.building);
  const cancelBuilding = useCharacterStore((s) => s.cancelBuilding);
  const createBuilt = useCharacterStore((s) => s.createBuilt);
  const createImported = useCharacterStore((s) => s.createImported);
  const exportFile = useCharacterStore((s) => s.exportFile);
  const duplicate = useCharacterStore((s) => s.duplicate);
  const remove = useCharacterStore((s) => s.remove);
  const setPortrait = useCharacterStore((s) => s.setPortrait);
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  /** Where the last export from a card went, by character. */
  const [exported, setExported] = useState<{ id: string; path: string } | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const current = characters.find((c) => c.id === openId) ?? null;
  if (building && !building.forJoined && building.way === 'pdf') {
    return (
      <PdfImport
        name={building.name}
        onCancel={cancelBuilding}
        onDone={(preview, name, edition) =>
          void createImported(name, preview, edition).then((made) => made && open(made.id))
        }
      />
    );
  }
  if (building && !building.forJoined) {
    const Builder = building.edition === '2014' ? GuidedBuilder2014 : GuidedBuilder;
    return (
      <Builder
        name={building.name}
        builtFor={building.builtFor}
        onCancel={cancelBuilding}
        onFinish={(sheet, build) =>
          void createBuilt(building.name, sheet, build).then((made) => made && open(made.id))
        }
      />
    );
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
        <button type="button" className="btn" onClick={() => void importFile()}>
          Import character…
        </button>
      </div>
      {error && (
        <div className="banner error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={clearError}>
            Dismiss
          </button>
        </div>
      )}
      {adding && <NewCharacterPanel onClose={() => setAdding(false)} />}
      {loaded && characters.length === 0 && !adding && (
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
                picture={
                  <CardPicture
                    name={c.name}
                    src={c.portrait ? libraryUrl(c.portrait) : null}
                    glyph="person"
                    onChoose={() => void setPortrait(c.id)}
                    onRemove={() => void setPortrait(c.id, true)}
                  />
                }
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
