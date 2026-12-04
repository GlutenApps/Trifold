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
import { useJoinedStore } from '../../stores/joinedStore';
import { CharacterContentPicker } from '../campaign/CharacterContentPicker';
import { JoinCampaignPanel } from '../joined/JoinCampaignPanel';
import { PlayingSection } from '../joined/PlayingSection';
import { deleteCampaign, switchCampaign } from '../shell/campaignFlow';
import { Icon } from '../shell/icons';
import { CampaignExportPanel, useCampaignPackageImport } from './CampaignPackages';
import { CardPicture, LibraryCard } from './LibraryCard';
import { UpdatePrompt } from '../settings/Updates';

/**
 * Library › Campaigns: one Create campaign button opens the three ways in (a blank campaign, a
 * Trifold campaign file, a Game Master XML file), and a card per campaign with Open (Back to console for the open one), Import into this
 * campaign, Export campaign inline in the card (ADR 0015) and a typed-DELETE removal. Opening a
 * campaign leaves the Library for the console (ADR 0004).
 *
 * With player mode on (docs/PLAYER-MODE.md) the page also has Join a campaign, and splits into
 * Running, the campaigns this Library runs, and Playing, the ones it joined. A Library that has
 * joined nothing shows no split.
 */

/** Inline confirm on a campaign card: the DM types DELETE before the folder goes. */
function DeleteCampaignConfirm({
  campaign,
  onCancel,
}: {
  campaign: CampaignSummary;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState('');
  const ready = typed === 'DELETE';
  return (
    <form
      className="campaign-delete"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) deleteCampaign(campaign.id, campaign.slug);
      }}
    >
      <p className="small">
        Delete <strong>{campaign.name}</strong> and everything in it: party, NPCs, notes,
        encounters, scenes and images. Type DELETE to confirm.
      </p>
      <div className="row">
        <input
          type="text"
          aria-label={`Type DELETE to delete ${campaign.name}`}
          placeholder="DELETE"
          autoFocus
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onCancel();
          }}
        />
        <button type="submit" className="btn danger" disabled={!ready}>
          Delete campaign
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Keep
        </button>
      </div>
    </form>
  );
}

/**
 * The panel under Create campaign: a name and Next for a blank campaign, then the two imports.
 * Game Master has a help button, since many DMs have never heard of it. A blank campaign and a
 * Game Master file both ask for Player Character Content next (ADR 0086), the default picked.
 */
function CreateCampaignPanel({
  onClose,
  importPackage,
  packageBusy,
}: {
  onClose: () => void;
  importPackage: () => void;
  packageBusy: boolean;
}) {
  const create = useCampaignStore((s) => s.create);
  const importXml = useCampaignStore((s) => s.importXml);
  const importing = useCampaignStore((s) => s.importing);
  const [name, setName] = useState('');
  const [help, setHelp] = useState(false);
  const [step, setStep] = useState<'blank' | 'xml' | null>(null);
  const [content, setContent] = useState<CharacterContent>(DEFAULT_CHARACTER_CONTENT);
  if (step) {
    return (
      <div
        className="card campaign-create"
        data-testid="campaign-create"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose();
        }}
      >
        <div className="campaign-create-way">
          <strong>{step === 'blank' ? name.trim() : 'Import from Game Master'}</strong>
          <p className="muted small">
            What can this campaign’s players build characters from? You can change it later in the
            campaign’s Edit details.
          </p>
          <CharacterContentPicker value={content} onChange={setContent} name="new-campaign" />
          <div className="row">
            <span className="spacer" />
            <button type="button" className="btn" onClick={() => setStep(null)}>
              Back
            </button>
            {step === 'blank' ? (
              <button
                type="button"
                className="btn primary"
                onClick={() => void create(name.trim(), content)}
              >
                Create
              </button>
            ) : (
              <button
                type="button"
                className="btn primary"
                disabled={importing}
                onClick={() => {
                  onClose();
                  void importXml('new', content);
                }}
              >
                Choose XML file…
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div
      className="card campaign-create"
      data-testid="campaign-create"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <form
        className="campaign-create-way"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) setStep('blank');
        }}
      >
        <strong>New blank campaign</strong>
        <p className="muted small">
          Start empty and add the party, notes and encounters as you go.
        </p>
        <div className="row">
          <input
            type="text"
            aria-label="New campaign name"
            placeholder="Campaign name"
            className="wide-input"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="btn primary" disabled={!name.trim()}>
            Next
          </button>
        </div>
      </form>
      <div className="campaign-create-way">
        <strong>Import a Trifold campaign</strong>
        <p className="muted small">
          A .trifold-campaign file exported from Trifold, on this computer or another one.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn"
            disabled={packageBusy}
            onClick={() => {
              onClose();
              importPackage();
            }}
          >
            Choose Trifold file…
          </button>
        </div>
      </div>
      <div className="campaign-create-way">
        <div className="row">
          <strong>Import from Game Master</strong>
          <button
            type="button"
            className="chrome-btn xs"
            aria-label="What is Game Master?"
            title="What is Game Master?"
            aria-expanded={help}
            onClick={() => setHelp((v) => !v)}
          >
            <Icon name="help" />
          </button>
        </div>
        <p className="muted small">
          A campaign XML file exported from the Game Master app: its party, NPCs, notes and
          encounters.
        </p>
        {help && (
          <p className="small campaign-create-help" data-testid="game-master-help">
            Game Master 5th Edition is a separate app for DMs, made by Lion’s Den. If you kept a
            campaign in it, export the campaign there as an XML file and choose that file here.
            Trifold only reads the file; nothing in Game Master changes. Compendium XML for the same
            app goes in Compendium › Sources, and a Fight Club GM export of one character goes into
            a campaign from its Party tab.
          </p>
        )}
        <div className="row">
          <button type="button" className="btn" disabled={importing} onClick={() => setStep('xml')}>
            Choose XML file…
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Library › Campaigns: create, import, open. Opening one enters the console. Both sections list
 * the most recently opened first, and a Library with many campaigns gets a filter by name.
 */
export function CampaignsPage() {
  const campaigns = useCampaignStore((s) => s.campaigns);
  const current = useCampaignStore((s) => s.current);
  const importXml = useCampaignStore((s) => s.importXml);
  const importing = useCampaignStore((s) => s.importing);
  const setCover = useCampaignStore((s) => s.setCover);
  const lastImport = useCampaignStore((s) => s.lastImport);
  const error = useCampaignStore((s) => s.error);
  const clearError = useCampaignStore((s) => s.clearError);
  const [creating, setCreating] = useState(false);
  const joinedCount = useJoinedStore((s) => s.joined.length);
  const playing = joinedCount > 0;
  const [filter, setFilter] = useState('');
  // A short list needs no filter; one that grows past a screenful gets it.
  const filterable = campaigns.length + joinedCount > FILTER_FROM;
  const query = filterable ? filter : '';
  const running = campaigns.filter((c) => matchesCampaignFilter(c.name, query));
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
  const split = playing;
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
      {error && (
        <div className="banner error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={clearError}>
            Dismiss
          </button>
        </div>
      )}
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
      {split && <h2>Running</h2>}
      {campaigns.length === 0 ? (
        <p className="muted">No campaigns yet. Start one, or bring one in, with Create campaign.</p>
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
                // A campaign not opened since this was recorded shows when it changed.
                when={
                  c.openedAt
                    ? `opened ${openedAgo(c.openedAt)}`
                    : `updated ${new Date(c.updatedAt).toLocaleDateString()}`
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
      <PlayingSection filter={query} />
      <p className="muted small">
        A campaign holds its party, NPCs, notes, encounters, scenes and playlists. Opening one
        enters the console with its tabs, dock and layouts as you left them; the Library stays a
        click away on the mark.
      </p>
    </section>
  );
}
