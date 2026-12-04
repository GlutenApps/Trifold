import { useEffect, useState } from 'react';
import {
  libraryUrl,
  type CampaignSummary,
  type JoinedSummary,
  type PdfSheetPreview,
} from '@trifold/api';
import {
  FILTER_FROM,
  classLine,
  matchesCampaignFilter,
  openedAgo,
  tableNumbers,
} from '@trifold/rules';
import { errorMessage, type Character } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { Icon } from '../shell/icons';
import { ChoiceRows, ChoiceTiles, Step, type Tile } from '../shell/Steps';
import { CardPicture, LibraryCard } from '../library/LibraryCard';
import { CharacterEditor, DeleteCharacterConfirm } from './CharacterEditor';
import { GuidedBuilder } from './builder/GuidedBuilder';
import { GuidedBuilder2014 } from './builder/GuidedBuilder2014';
import { PdfImport } from './PdfImport';

/**
 * Library › Characters (docs/PLAYER-MODE.md, Part 3; ADR 0068): the player's characters, shared
 * by every campaign they join. New character makes an External character (the sheet kept in
 * another app, the table's numbers entered here) or a Trifold character (the sheet here, its
 * numbers worked out), or imports a character file. A character opens in its editor on this page.
 */

/** "Fighter 5 · AC 18 · 44 HP", or what is missing. */
export function characterLine(character: Character): string {
  const n = tableNumbers(character);
  const cls = n.classText || `Level ${n.level}`;
  return `${cls} · AC ${n.ac} · ${n.maxHp} HP`;
}

type CharacterWay = 'trifold' | 'external' | 'file';
type TrifoldStart = 'guided' | 'blank' | 'pdf';

const CHARACTER_WAYS: ReadonlyArray<Tile<CharacterWay>> = [
  {
    value: 'trifold',
    title: 'Trifold character',
    detail: 'The sheet lives here; Trifold works out the numbers.',
    icon: 'person',
  },
  {
    value: 'external',
    title: 'External character',
    detail: 'The sheet lives in another app; enter the numbers the table needs.',
    icon: 'external',
  },
  {
    value: 'file',
    title: 'Character file',
    detail: 'A character exported from Trifold, on this computer or another.',
    icon: 'folder',
  },
];

const TRIFOLD_STARTS: ReadonlyArray<Tile<TrifoldStart>> = [
  {
    value: 'guided',
    title: 'Guided builder',
    detail: 'Choose a class, background, species and scores; Trifold fills the sheet in.',
    icon: 'quill',
  },
  {
    value: 'blank',
    title: 'Blank sheet',
    detail: 'Fill the sheet in yourself.',
    icon: 'card',
  },
  {
    value: 'pdf',
    title: 'Import from PDF',
    detail: 'Read a sheet PDF another app exported, then check it over.',
    icon: 'template',
  },
];

const RULES: ReadonlyArray<Tile<Character['edition']>> = [
  { value: '2024', title: '2024 rules', detail: 'The current rules (SRD 5.2.1).', icon: 'tome' },
  {
    value: '2014',
    title: 'Legacy rules (2014)',
    detail: 'The earlier rules (SRD 5.1).',
    icon: 'scroll',
  },
];

/** A file's name without its folder. */
const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** "Fighter 5 · Dwarf" from a sheet read from a PDF, or what it lacks. */
function pdfLine(preview: PdfSheetPreview): string {
  const parts = [classLine(preview.sheet), preview.sheet.species].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'no class or species read';
}

/**
 * New character (ADR 0068, ADR 0073, ADR 0086; docs/BUILDER.md), as numbered steps taken one at
 * a time: what kind of character, then how a Trifold one starts, then only what that needs. A
 * PDF or a character file is chosen and read here, and what it holds is shown before anything
 * is written; a PDF's sheet then opens to check over.
 */
export function NewCharacterPanel({
  onCreated,
  onGuided,
  onClose,
  forJoined = false,
  initialName = '',
  initialStart,
}: {
  onCreated?(character: Character): void;
  /** The guided builder or the PDF check-over was chosen and opened (docs/BUILDER.md). */
  onGuided?(): void;
  onClose(): void;
  /** Made from a joined campaign: the builder's result is linked to it. */
  forJoined?: boolean;
  /** The name to start with: the PC the player holds, when they set up its sheet (ADR 0078). */
  initialName?: string;
  /** A Trifold character's start, already chosen (Set up a sheet's Build or Import from PDF). */
  initialStart?: TrifoldStart;
}) {
  const create = useCharacterStore((s) => s.create);
  const startBuilding = useCharacterStore((s) => s.startBuilding);
  const importFile = useCharacterStore((s) => s.importFile);
  const [name, setName] = useState(initialName);
  const [way, setWay] = useState<CharacterWay | null>(initialStart ? 'trifold' : null);
  const [start, setStart] = useState<TrifoldStart | null>(initialStart ?? null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pdf, setPdf] = useState<PdfSheetPreview | null>(null);
  const [file, setFile] = useState<{ path: string; character: Character } | null>(null);
  // For which campaign? (ADR 0086): its Player Character Content is what the builder offers.
  // From a joined campaign it is that campaign, without asking.
  const joinedOpen = useJoinedStore((s) => s.current);
  const gmOpen = useCampaignStore((s) => s.current?.campaign ?? null);
  const [running, setRunning] = useState<CampaignSummary[]>([]);
  const [playing, setPlaying] = useState<JoinedSummary[]>([]);
  const [campaignFilter, setCampaignFilter] = useState('');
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

  const readPdf = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const read = await window.trifold.characters.readPdf();
      if (read) setPdf(read);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const readFile = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const read = await window.trifold.characters.readFile();
      if (read) setFile(read);
    } catch (err) {
      setProblem(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const trifold = way === 'trifold';
  const ready =
    way === 'external' ||
    (way === 'file' && !!file) ||
    (trifold && (start === 'guided' || start === 'blank' || (start === 'pdf' && !!pdf)));

  const submit = () => {
    if (way === 'file' && file) {
      setBusy(true);
      void importFile(file.path).then((made) => {
        setBusy(false);
        if (made) {
          onCreated?.(made);
          onClose();
        }
      });
      return;
    }
    if (trifold && start === 'pdf' && pdf) {
      // Import from PDF (ADR 0073): the sheet read here opens to check over.
      startBuilding('', forJoined, 'pdf', pdf.edition, builtFor, pdf);
      onGuided?.();
      onClose();
      return;
    }
    if (trifold && start === 'guided') {
      startBuilding(name.trim() || 'Unnamed character', forJoined, 'guided', rules, builtFor);
      onGuided?.();
      onClose();
      return;
    }
    const kind = way === 'external' ? 'external' : 'trifold';
    setBusy(true);
    void create(kind, name, kind === 'trifold' ? builtFor : null).then((made) => {
      setBusy(false);
      if (made) {
        onCreated?.(made);
        onClose();
      }
    });
  };

  // Steps are numbered as they appear.
  let n = 1;
  const next = () => (n += 1);
  const asksName = way === 'external' || (trifold && (start === 'guided' || start === 'blank'));
  const asksCampaign = trifold && !!start && !forJoined;
  const asksRules = trifold && start === 'guided';
  const allCampaigns = playing.length + running.length;
  const campaignQuery = allCampaigns > FILTER_FROM ? campaignFilter : '';
  const rulesOf = (edition: '2024' | '2014' | undefined) =>
    edition === '2014' ? 'Legacy rules (2014)' : '2024 rules';

  return (
    <form
      className="card create-panel"
      data-testid="new-character"
      aria-label="New character"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) submit();
      }}
    >
      <div className="row create-panel-head">
        <strong className="create-panel-title">New character</strong>
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn"
          aria-label="Close New character"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <Step n={1} title="What kind of character?">
        <ChoiceTiles<CharacterWay>
          legend="What kind of character?"
          name="character-kind"
          value={way}
          onChange={(w) => {
            setWay(w);
            setProblem(null);
          }}
          tiles={CHARACTER_WAYS}
          autoFocus={!initialStart}
        />
      </Step>
      {trifold && (
        <Step n={next()} title="How do you want to start?">
          <ChoiceTiles<TrifoldStart>
            legend="How do you want to start?"
            name="character-start"
            value={start}
            onChange={(s) => {
              setStart(s);
              setProblem(null);
            }}
            tiles={TRIFOLD_STARTS}
          />
        </Step>
      )}
      {asksName && (
        <Step n={next()} title="Name the character">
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
        </Step>
      )}
      {(way === 'file' || (trifold && start === 'pdf')) && (
        <Step
          n={next()}
          title={way === 'file' ? 'Choose the file' : 'Choose the PDF'}
          hint={
            way === 'file'
              ? 'Trifold reads it and shows who it is; nothing is added until Import.'
              : 'Trifold reads its fields on this computer; nothing is saved until you check the sheet over and create it.'
          }
        >
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void (way === 'file' ? readFile() : readPdf())}
            >
              {busy
                ? 'Reading…'
                : way === 'file'
                  ? file
                    ? 'Choose another file…'
                    : 'Choose character file…'
                  : pdf
                    ? 'Choose another PDF…'
                    : 'Choose PDF…'}
            </button>
          </div>
          {problem && (
            <p className="warn-text small" role="alert">
              {problem}
            </p>
          )}
          {way === 'file' && file && (
            <p className="create-picked small" data-testid="character-file-picked">
              <Icon name="check" />
              <span>
                <strong>{file.character.name}</strong> · {characterLine(file.character)}
                <span className="muted"> · from {baseName(file.path)}</span>
              </span>
            </p>
          )}
          {trifold && start === 'pdf' && pdf && (
            <p className="create-picked small" data-testid="character-pdf-picked">
              <Icon name="check" />
              <span>
                <strong>{pdf.name || 'No name on the sheet'}</strong> · {pdfLine(pdf)}
                <span className="muted"> · from {pdf.fileName}</span>
              </span>
            </p>
          )}
        </Step>
      )}
      {asksCampaign && (
        <Step
          n={next()}
          title="For which campaign?"
          hint="The builder offers what the campaign’s Player Character Content allows."
        >
          {allCampaigns > FILTER_FROM && (
            <input
              type="search"
              className="campaign-filter"
              aria-label="Filter campaigns"
              placeholder="Filter campaigns by name"
              value={campaignFilter}
              onChange={(e) => setCampaignFilter(e.target.value)}
            />
          )}
          <ChoiceRows
            legend="For which campaign?"
            name="character-campaign"
            value={builtFor ? forId : ''}
            onChange={chooseCampaign}
            groups={[
              {
                label: 'Campaigns you play in',
                rows: playing
                  .filter((j) =>
                    matchesCampaignFilter(j.campaignName || 'Unnamed campaign', campaignQuery),
                  )
                  .map((j) => ({
                    value: j.campaignId,
                    title: j.campaignName || 'Unnamed campaign',
                    detail: rulesOf(j.preferredEdition),
                  })),
              },
              {
                label: 'Your campaigns',
                hint: 'for a pre-generated character',
                rows: running
                  .filter((c) => matchesCampaignFilter(c.name, campaignQuery))
                  .map((c) => ({
                    value: c.id,
                    title: c.name,
                    detail: rulesOf(c.preferredEdition),
                  })),
              },
              {
                label: '',
                rows: [
                  {
                    value: '',
                    title: 'No campaign',
                    detail: 'Build from everything in your Library.',
                  },
                ],
              },
            ]}
          />
        </Step>
      )}
      {asksRules && (
        <Step n={next()} title="Which rules?">
          <ChoiceTiles<Character['edition']>
            legend="Which rules?"
            name="character-rules"
            value={rules}
            onChange={setRules}
            tiles={RULES}
          />
        </Step>
      )}
      <div className="row create-panel-foot">
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!ready || busy}>
          {way === 'file'
            ? 'Import'
            : trifold && start === 'guided'
              ? 'Start building'
              : trifold && start === 'pdf'
                ? 'Check the sheet'
                : 'Create'}
        </button>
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
        initial={building.preview}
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
