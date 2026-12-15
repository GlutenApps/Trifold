import { useEffect, useState } from 'react';
import { mediaUrl, type CampaignSummary } from '@trifold/api';
import {
  DEFAULT_CHARACTER_CONTENT,
  FILTER_FROM,
  matchesCampaignFilter,
  openedAgo,
} from '@trifold/rules';
import type { CharacterContent } from '@trifold/schema';
import { useAppStore } from '../../stores/appStore';
import { useCampaignStore } from '../../stores/campaignStore';
import { CampaignErrorBanner } from '../campaign/CampaignErrorBanner';
import { useJoinedStore } from '../../stores/joinedStore';
import { useShellStore } from '../../stores/shellStore';
import {
  CharacterContentHelp,
  CharacterContentHelpButton,
  CharacterContentPicker,
} from '../campaign/CharacterContentPicker';
import { ChoiceTiles, Step, type Tile } from '../shell/Steps';
import { JoinCampaignPanel } from '../joined/JoinCampaignPanel';
import { PlayingSection } from '../joined/PlayingSection';
import { deleteCampaign, newCampaign, switchCampaign } from '../shell/campaignFlow';
import { Icon } from '../shell/icons';
import { TypedDeleteConfirm } from '../shell/TypedDeleteConfirm';
import { CampaignExportPanel, useCampaignPackageImport } from './CampaignPackages';
import { ArchiveButton, ArchivedBadge, CardPicture, LibraryCard } from './LibraryCard';
import { UpdatePrompt } from '../settings/Updates';
import { formatDate } from '../../format';

/** Inline confirm on a campaign card: the DM types DELETE before the folder goes. */
function DeleteCampaignConfirm({
  campaign,
  onCancel,
}: {
  campaign: CampaignSummary;
  onCancel: () => void;
}) {
  return (
    <TypedDeleteConfirm
      name={campaign.name}
      action="Delete campaign"
      onDelete={() => deleteCampaign(campaign.id, campaign.slug)}
      onCancel={onCancel}
    >
      Delete <strong>{campaign.name}</strong> and everything in it: party, NPCs, notes, encounters,
      scenes and images. Type DELETE to confirm.
    </TypedDeleteConfirm>
  );
}

type CampaignWay = 'blank' | 'trifold' | 'gm';

const CAMPAIGN_WAYS: ReadonlyArray<Tile<CampaignWay>> = [
  {
    value: 'blank',
    title: 'Blank campaign',
    detail: 'Start empty; add the party, notes and encounters as you go.',
    icon: 'campaign',
  },
  {
    value: 'trifold',
    title: 'Trifold campaign file',
    detail: 'A .trifold-campaign file exported from Trifold.',
    icon: 'folder',
  },
  {
    value: 'gm',
    title: 'Game Master XML',
    detail: 'A campaign exported from the Game Master app.',
    icon: 'template',
  },
];

/** A file's name without its folder, for "Chosen: …". */
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/**
 * Create campaign (ADR 0015, ADR 0086), as numbered steps taken one at a time: how to start,
 * then only what that way needs. A blank campaign asks for a name and its Player Character
 * Content; a Game Master file is chosen, then its Player Character Content; a Trifold file is
 * chosen and goes on to its own import panel, which carries the file's setting.
 */
function CreateCampaignPanel({
  start,
  onClose,
  importPackage,
  packageBusy,
}: {
  /** The way already picked when the campaign menu opened the panel. */
  start: CampaignWay | null;
  onClose: () => void;
  importPackage: () => void;
  packageBusy: boolean;
}) {
  const create = useCampaignStore((s) => s.create);
  const importXml = useCampaignStore((s) => s.importXml);
  const importing = useCampaignStore((s) => s.importing);
  const [way, setWay] = useState<CampaignWay | null>(start);
  const [name, setName] = useState('');
  const [xmlFile, setXmlFile] = useState<string | null>(null);
  const [gmHelp, setGmHelp] = useState(false);
  const [contentHelp, setContentHelp] = useState(false);
  const [content, setContent] = useState<CharacterContent>(DEFAULT_CHARACTER_CONTENT);

  const ready = way === 'blank' ? !!name.trim() : way === 'gm' ? !!xmlFile : false;
  const submit = () => {
    // A new campaign takes the open one's place, which asks first while the table is live.
    if (way === 'blank' && name.trim()) {
      const made = name.trim();
      newCampaign(() => create(made, content));
    }
    if (way === 'gm' && xmlFile) {
      onClose();
      newCampaign(() => importXml('new', content, xmlFile));
    }
  };
  // The content step comes once there is something to set it for.
  const asksContent = (way === 'blank' && !!name.trim()) || (way === 'gm' && !!xmlFile);

  return (
    <form
      className="card create-panel"
      data-testid="campaign-create"
      aria-label="Create campaign"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) submit();
      }}
    >
      <div className="row create-panel-head">
        <strong className="create-panel-title">Create campaign</strong>
        <span className="spacer" />
        <button
          type="button"
          className="chrome-btn"
          aria-label="Close Create campaign"
          title="Close"
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <Step n={1} title="How do you want to start?">
        <ChoiceTiles<CampaignWay>
          legend="How do you want to start?"
          name="campaign-way"
          value={way}
          onChange={setWay}
          tiles={CAMPAIGN_WAYS}
          autoFocus
        />
      </Step>
      {way === 'blank' && (
        <Step n={2} title="Name the campaign">
          <input
            type="text"
            aria-label="New campaign name"
            placeholder="Campaign name"
            className="wide-input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Step>
      )}
      {way === 'trifold' && (
        <Step
          n={2}
          title="Choose the file"
          hint="Trifold reads it and asks how to bring it in: as a copy, or over the campaign it came from."
        >
          <div className="row">
            <button
              type="button"
              className="btn primary"
              disabled={packageBusy}
              onClick={() => {
                onClose();
                importPackage();
              }}
            >
              Choose Trifold file…
            </button>
          </div>
        </Step>
      )}
      {way === 'gm' && (
        <Step
          n={2}
          title="Choose the file"
          hint="Its party, NPCs, notes and encounters come in. Nothing in Game Master changes."
          aside={
            <button
              type="button"
              className="chrome-btn xs"
              aria-label="What is Game Master?"
              title="What is Game Master?"
              aria-expanded={gmHelp}
              onClick={() => setGmHelp((v) => !v)}
            >
              <Icon name="help" />
            </button>
          }
        >
          {gmHelp && (
            <p className="small campaign-create-help" data-testid="game-master-help">
              Game Master 5th Edition is a separate app for GMs, made by Lion’s Den. If you kept a
              campaign in it, export the campaign there as an XML file and choose that file here.
              Trifold only reads the file; nothing in Game Master changes. Compendium XML for the
              same app goes in Compendium › Sources, and a Fight Club GM export of one character
              goes into a campaign from its Party tab.
            </p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={importing}
              onClick={() =>
                void window.trifold.campaigns
                  .chooseXmlFile()
                  .then((path) => path && setXmlFile(path))
                  .catch(() => undefined)
              }
            >
              {xmlFile ? 'Choose another file…' : 'Choose XML file…'}
            </button>
          </div>
          {xmlFile && (
            <p className="create-picked small" data-testid="campaign-xml-picked">
              <Icon name="check" />
              <span>
                Chosen: <strong>{fileName(xmlFile)}</strong>
              </span>
            </p>
          )}
        </Step>
      )}
      {asksContent && (
        <Step
          n={3}
          title="Player Character Content"
          hint="What this campaign’s players can build characters from. You can change it later in the campaign’s Edit details."
          aside={
            <CharacterContentHelpButton
              open={contentHelp}
              onToggle={() => setContentHelp((v) => !v)}
            />
          }
        >
          {contentHelp && <CharacterContentHelp />}
          <CharacterContentPicker
            value={content}
            onChange={setContent}
            name="new-campaign"
            inStep
          />
        </Step>
      )}
      <div className="row create-panel-foot">
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        {way !== 'trifold' && (
          <button
            type="submit"
            className="btn primary"
            disabled={!ready || (way === 'gm' && importing)}
          >
            {way === 'gm' ? 'Import' : 'Create'}
          </button>
        )}
      </div>
    </form>
  );
}

/**
 * Library › Campaigns: one Create campaign button opens its steps (a blank campaign, a Trifold
 * campaign file or a Game Master XML file, then what that way needs), and a card per campaign
 * with Open (Back to console for the open one, which also has Import Game Master XML), Export
 * campaign inline in the card (ADR 0015), Duplicate and a typed-DELETE removal. Opening a
 * campaign leaves the Library for the console (ADR 0004).
 *
 * The page also has Join a campaign (docs/PLAYER-MODE.md), and splits into Running, the
 * campaigns this Library runs, and Playing, the ones it joined. A Library that has joined
 * nothing shows no split. Both sections list the most recently opened first, and a Library with
 * many campaigns gets a filter by name.
 */
export function CampaignsPage() {
  const campaigns = useCampaignStore((s) => s.campaigns);
  const current = useCampaignStore((s) => s.current);
  const importXml = useCampaignStore((s) => s.importXml);
  const importing = useCampaignStore((s) => s.importing);
  const setCover = useCampaignStore((s) => s.setCover);
  const duplicate = useCampaignStore((s) => s.duplicate);
  const lastImport = useCampaignStore((s) => s.lastImport);
  const [creating, setCreating] = useState(false);
  // The campaign menu's New campaign and Import Game Master XML open Create campaign on that way.
  const wantsCreate = useShellStore((s) => s.wantsCreate);
  const [startWay, setStartWay] = useState<CampaignWay | null>(null);
  useEffect(() => {
    if (!wantsCreate) return;
    useShellStore.setState({ wantsCreate: null });
    setStartWay(wantsCreate);
    setJoining(false);
    setCreating(true);
  }, [wantsCreate]);
  const joinedCount = useJoinedStore((s) => s.joined.length);
  const anyJoinedArchived = useJoinedStore((s) => s.joined.some((j) => j.archived));
  const setArchived = useCampaignStore((s) => s.setArchived);
  const playing = joinedCount > 0;
  const [filter, setFilter] = useState('');
  // Archived campaigns (DESIGN.md §6.3) wait under Show archived; the open one stays.
  const [showArchived, setShowArchived] = useState(false);
  const anyArchived = anyJoinedArchived || campaigns.some((c) => c.archived);
  const showingArchived = anyArchived && showArchived;
  const listed = campaigns.filter(
    (c) => showingArchived || !c.archived || current?.campaign.id === c.id,
  );
  // A short list needs no filter; one that grows past a screenful gets it.
  const filterable = campaigns.length + joinedCount > FILTER_FROM;
  const query = filterable ? filter : '';
  const running = listed.filter((c) => matchesCampaignFilter(c.name, query));
  const joinError = useJoinedStore((s) => s.error);
  const clearJoinError = useJoinedStore((s) => s.clearError);
  const loadJoined = useJoinedStore((s) => s.load);
  // A player's first run opens Join a campaign straight away (ADR 0077).
  const [joining, setJoining] = useState(() => {
    const wanted = useJoinedStore.getState().wantsJoin;
    if (wanted) useJoinedStore.setState({ wantsJoin: false });
    return wanted;
  });
  const player = useAppStore((s) => s.library?.settings?.role === 'player');
  useEffect(() => {
    void loadJoined();
  }, [loadJoined]);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [exporting, setExporting] = useState<string | null>(null);
  const packageImport = useCampaignPackageImport();

  return (
    <section className="campaigns-page">
      <div className="row">
        <h1>Campaigns</h1>
        <span className="spacer" />
        <button
          type="button"
          className={`btn${player ? ' primary' : ''}${joining ? ' on' : ''}`}
          aria-expanded={joining}
          onClick={() => {
            setCreating(false);
            setJoining((v) => !v);
          }}
        >
          Join a campaign
        </button>
        <button
          type="button"
          className={`btn${player ? '' : ' primary'}${creating ? ' on' : ''}`}
          aria-expanded={creating}
          onClick={() => {
            setJoining(false);
            setStartWay(null);
            setCreating((v) => !v);
          }}
        >
          <Icon name="plus" />
          Create campaign
        </button>
      </div>
      <UpdatePrompt />
      {creating && (
        <CreateCampaignPanel
          key={startWay ?? 'none'}
          start={startWay}
          onClose={() => setCreating(false)}
          importPackage={() => void packageImport.pick()}
          packageBusy={packageImport.busy}
        />
      )}
      {joining && <JoinCampaignPanel onClose={() => setJoining(false)} />}
      {joinError && (
        <div className="banner error" role="alert">
          <span>{joinError}</span>
          <button type="button" className="btn small" onClick={clearJoinError}>
            Dismiss
          </button>
        </div>
      )}
      {packageImport.panel}
      <CampaignErrorBanner />
      {lastImport && (
        <p className="muted" data-testid="campaign-import-report">
          {lastImport.mode === 'new' ? 'Imported' : 'Merged'} {lastImport.name}:{' '}
          {lastImport.counts.pcs} PCs, {lastImport.counts.npcs} NPCs, {lastImport.counts.notes}{' '}
          notes, {lastImport.counts.adventures} adventure folders, {lastImport.counts.encounters}{' '}
          encounters
          {lastImport.warnings.length
            ? ` · ${lastImport.warnings.length} warnings: ${lastImport.warnings.join('; ')}`
            : ''}
        </p>
      )}
      {(filterable || anyArchived) && (
        <div className="row campaign-filters" role="group" aria-label="Filter campaigns">
          {filterable && (
            <input
              type="search"
              className="campaign-filter"
              aria-label="Filter campaigns"
              placeholder="Filter campaigns by name"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
          {anyArchived && (
            <label className="check">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
              />
              Show archived
            </label>
          )}
        </div>
      )}
      {playing && <h2>Running</h2>}
      {campaigns.length === 0 ? (
        <p className="muted">No campaigns yet. Start one, or bring one in, with Create campaign.</p>
      ) : listed.length === 0 ? (
        <p className="muted">Every campaign you run is archived. Show archived lists them.</p>
      ) : running.length === 0 ? (
        <p className="muted">No running campaigns match “{query.trim()}”.</p>
      ) : (
        <div className="campaign-grid">
          {running.map((c) => {
            const isCurrent = current?.campaign.id === c.id;
            return (
              <LibraryCard
                key={c.id}
                name={c.name}
                live={isCurrent}
                testId="campaign-card"
                // A campaign not opened since this was recorded shows when it changed.
                when={
                  <>
                    {c.archived && <ArchivedBadge />}{' '}
                    {c.openedAt
                      ? `opened ${openedAgo(c.openedAt)}`
                      : `updated ${formatDate(c.updatedAt)}`}
                  </>
                }
                detail={`${c.pcCount} PCs · ${c.encounterCount} encounters`}
                picture={
                  <CardPicture
                    name={c.name}
                    src={c.cover ? mediaUrl(c.slug, c.cover) : null}
                    glyph="campaign"
                    onChoose={() => void setCover(c.id)}
                    onRemove={() => void setCover(c.id, true)}
                  />
                }
                actions={
                  <>
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => switchCampaign(c.id)}
                    >
                      {isCurrent ? 'Back to console' : 'Open'}
                    </button>
                    {isCurrent && (
                      <button
                        type="button"
                        className="btn"
                        disabled={importing}
                        title="Merge a Game Master campaign XML, or a Fight Club GM export, into this campaign"
                        onClick={() => void importXml('merge')}
                      >
                        Import Game Master XML…
                      </button>
                    )}
                  </>
                }
                tools={
                  <>
                    <button
                      type="button"
                      className="chrome-btn"
                      title="Export campaign…"
                      aria-label={`Export ${c.name}…`}
                      aria-expanded={exporting === c.id}
                      onClick={() => setExporting(exporting === c.id ? null : c.id)}
                    >
                      <Icon name="export" />
                    </button>
                    <button
                      type="button"
                      className="chrome-btn"
                      title="Duplicate: a copy without its players"
                      aria-label={`Duplicate ${c.name}`}
                      onClick={() => void duplicate(c.id)}
                    >
                      <Icon name="duplicate" />
                    </button>
                    <ArchiveButton
                      name={c.name}
                      archived={!!c.archived}
                      onToggle={() => void setArchived(c.id, !c.archived)}
                    />
                    {deleting !== c.id && (
                      <button
                        type="button"
                        className="chrome-btn danger"
                        title="Delete campaign…"
                        aria-label={`Delete ${c.name}…`}
                        onClick={() => setDeleting(c.id)}
                      >
                        <Icon name="trash" />
                      </button>
                    )}
                  </>
                }
              >
                {exporting === c.id && (
                  <CampaignExportPanel campaign={c} onClose={() => setExporting(null)} />
                )}
                {deleting === c.id && (
                  <DeleteCampaignConfirm campaign={c} onCancel={() => setDeleting(null)} />
                )}
              </LibraryCard>
            );
          })}
        </div>
      )}
      <PlayingSection filter={query} showArchived={showingArchived} />
      <p className="muted small">
        A campaign holds its party, NPCs, notes, encounters, scenes and playlists. Opening one
        enters the console with its tabs, dock and layouts as you left them; the Library stays a
        click away on the mark.
      </p>
    </section>
  );
}
