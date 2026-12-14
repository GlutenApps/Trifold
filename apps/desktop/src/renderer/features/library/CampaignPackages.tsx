import { useEffect, useState } from 'react';
import type {
  CampaignExportPreview,
  CampaignPackageInfo,
  CampaignPackageMode,
  CampaignPackageResult,
  CampaignSummary,
} from '@trifold/api';
import { booksMissing, campaignSourceId, DEFAULT_CHARACTER_CONTENT } from '@trifold/rules';
import { CharacterContent, type CampaignExportOptions } from '@trifold/schema';
import { useAppStore } from '../../stores/appStore';
import { useCampaignStore } from '../../stores/campaignStore';
import { flushPendingSaves } from '../../stores/pendingSaves';
import { useShellStore } from '../../stores/shellStore';
import { CharacterContentPicker } from '../campaign/CharacterContentPicker';
import { InlineConfirm } from '../shell/InlineConfirm';
import { campaignRewritten } from '../shell/campaignFlow';
import { joinNames, plural } from '../../format';
import { done, failed, ResultMessage, type Result } from '../shell/ResultMessage';
import { userContentLine, useXmlExport } from '../settings/xmlExport';

/**
 * Campaign export and import (ADR 0015). `CampaignExportPanel` sits inline in a campaign's card;
 * `useCampaignPackageImport` gives Library › Campaigns' create panel its Import a Trifold
 * campaign… action (`pick`) and the panel that shows what a picked file holds before anything is written, offering Replace or
 * Import as a copy when the Library already has the campaign.
 */
/**
 * Export campaign (ADR 0015), inline in the campaign's card: the state to keep, what to include,
 * what stays behind, then the OS save dialog. Below it, a campaign with creatures of its own can
 * export them as compendium XML for the other apps (ADR 0098).
 */
export function CampaignExportPanel({
  campaign,
  onClose,
}: {
  campaign: CampaignSummary;
  onClose(): void;
}) {
  const [options, setOptions] = useState<CampaignExportOptions>({
    state: 'asIs',
    party: true,
    homebrew: true,
    layout: false,
  });
  const [preview, setPreview] = useState<CampaignExportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Result | null>(null);
  const set = (patch: Partial<CampaignExportOptions>) => setOptions((o) => ({ ...o, ...patch }));

  useEffect(() => {
    let live = true;
    void window.trifold.campaigns
      .exportPreview(campaign.id, options)
      .then((p) => live && setPreview(p))
      .catch(() => live && setPreview(null));
    return () => {
      live = false;
    };
  }, [campaign.id, options]);

  const exportNow = async () => {
    setBusy(true);
    setMessage(null);
    try {
      // The open campaign's last edits go into the file.
      await flushPendingSaves();
      const path = await window.trifold.campaigns.exportTo(campaign.id, options);
      if (path) setMessage(done(`Exported to ${path}`));
    } catch (err) {
      setMessage(failed(err));
    } finally {
      setBusy(false);
    }
  };

  const id = (name: string) => `export-${campaign.id}-${name}`;
  return (
    <div
      className="campaign-panel"
      role="group"
      aria-label={`Export ${campaign.name}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="row" role="radiogroup" aria-label="State">
        <span className="muted small">State</span>
        <label className="field inline">
          <input
            type="radio"
            name={id('state')}
            checked={options.state === 'asIs'}
            onChange={() => set({ state: 'asIs' })}
          />
          As it is now
        </label>
        <label className="field inline">
          <input
            type="radio"
            name={id('state')}
            checked={options.state === 'fresh'}
            onChange={() => set({ state: 'fresh' })}
          />
          Fresh start
        </label>
      </div>
      <p className="muted small">
        {options.state === 'fresh'
          ? 'Keeps notes, maps, token positions, encounters and NPCs; resets HP, the dead, fights in progress and their logs.'
          : 'Everything as it stands, including a fight in progress.'}
      </p>
      <div className="row">
        <label
          className="field inline"
          title="The PC cards, with their tokens on the maps and their places in encounters. Left out, those go too."
        >
          <input
            type="checkbox"
            checked={options.party}
            onChange={(e) => set({ party: e.target.checked })}
          />
          Party ({plural(campaign.pcCount, 'PC card')})
        </label>
        <label className="field inline">
          <input
            type="checkbox"
            checked={options.homebrew}
            onChange={(e) => set({ homebrew: e.target.checked })}
          />
          Homebrew it uses ({plural(preview?.homebrew ?? 0, 'record')})
        </label>
        <label className="field inline">
          <input
            type="checkbox"
            checked={options.layout}
            onChange={(e) => set({ layout: e.target.checked })}
          />
          Console layout
        </label>
      </div>
      {preview && preview.importedRecords > 0 && (
        <p className="muted small" data-testid="export-imported-note">
          {plural(preview.importedRecords, 'record')} from imported sources{' '}
          {preview.importedRecords === 1 ? 'is' : 'are'} not included;{' '}
          {preview.importedRecords === 1 ? 'it appears' : 'they appear'} if the other Library has
          the same sources. Scene music is never included.
        </p>
      )}
      {preview && preview.art > 0 && (
        <p className="muted small" data-testid="export-art-note">
          {plural(preview.art, 'creature picture')} from Creature art{' '}
          {preview.art === 1 ? 'goes' : 'go'} with it; a Library that has its own art for a creature
          keeps it.
        </p>
      )}
      <ResultMessage result={message} onDismiss={() => setMessage(null)} />
      <div className="row">
        <span className="spacer" />
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => void exportNow()}
        >
          {busy ? 'Exporting…' : 'Export…'}
        </button>
      </div>
      <CreaturesXmlExport campaign={campaign} />
    </div>
  );
}

/**
 * The campaign's own creatures (ADR 0035) as compendium XML (ADR 0098), shown only when it has
 * some: the creatures a DM made for it, to take into the other apps.
 */
function CreaturesXmlExport({ campaign }: { campaign: CampaignSummary }) {
  const sourceId = campaignSourceId(campaign.slug);
  const [creatures, setCreatures] = useState(0);
  const xml = useXmlExport(sourceId, `${campaign.name} creatures`);
  useEffect(() => {
    let live = true;
    void window.trifold.sources
      .exportPreview(sourceId)
      .then((p) => live && setCreatures(Object.values(p.written).reduce((a, n) => a + (n ?? 0), 0)))
      // A campaign with no creatures of its own has nothing to export.
      .catch(() => live && setCreatures(0));
    return () => {
      live = false;
    };
  }, [sourceId]);
  if (creatures === 0) return null;
  return (
    <div className="campaign-xml" data-testid="creatures-xml">
      <div className="row">
        <span className="muted small">
          Its own {plural(creatures, 'creature')}, as compendium XML for the other apps
        </span>
        <span className="spacer" />
        {xml.warning ? (
          <InlineConfirm
            name={campaign.name}
            verb="Export"
            question="Export copies of user content?"
            action="Export…"
            tone="primary"
            keep="Cancel"
            onConfirm={() => void xml.confirm()}
            onKeep={xml.cancel}
          />
        ) : (
          <button
            type="button"
            className="btn"
            disabled={xml.busy}
            onClick={() => void xml.start()}
          >
            Export creatures as XML…
          </button>
        )}
      </div>
      {xml.warning && (
        <p className="muted small" data-testid="export-warning">
          ⚠ {userContentLine(xml.warning)}
        </p>
      )}
      <ResultMessage result={xml.message} onDismiss={xml.dismiss} testId="creatures-exported" />
    </div>
  );
}

function resultText(r: CampaignPackageResult): string {
  const parts = [
    `${r.mode === 'replace' ? 'Replaced' : 'Imported'} ${r.campaign.name}`,
    r.homebrewAdded ? `${plural(r.homebrewAdded, 'homebrew record')} added` : null,
    r.homebrewKept
      ? `${plural(r.homebrewKept, 'homebrew record')} already here kept as they were`
      : null,
    r.artAdded ? `${plural(r.artAdded, 'creature picture')} added` : null,
    r.unresolved ? `${plural(r.unresolved, 'record')} this Library does not have` : null,
    r.skipped
      ? `${plural(r.skipped, 'file')} in the export left out: damaged, or saved by a newer Trifold`
      : null,
    r.safety ? `a backup was written first (${r.safety})` : null,
  ];
  return parts.filter(Boolean).join(' · ');
}

/**
 * Import campaign (ADR 0015): pick a `.trifold-campaign`, see what it is, choose how. The button
 * goes in the page's header row and the panel below it.
 */
export function useCampaignPackageImport(): {
  pick: () => Promise<void>;
  busy: boolean;
  panel: JSX.Element | null;
} {
  const [picked, setPicked] = useState<CampaignPackageInfo | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Result | null>(null);
  // Player Character Content (ADR 0086): the file's, picked in advance, to keep or change.
  const [content, setContent] = useState<CharacterContent>(DEFAULT_CHARACTER_CONTENT);
  const [libraryBooks, setLibraryBooks] = useState<ReadonlySet<string> | null>(null);
  useEffect(() => {
    const carried = picked?.manifest?.campaign?.characterContent;
    setContent(carried ? CharacterContent.parse(carried) : DEFAULT_CHARACTER_CONTENT);
    if (!picked || picked.problem) return;
    let live = true;
    window.trifold.books
      .list()
      .then((books) => live && setLibraryBooks(new Set(books.map((b) => b.key))))
      .catch(() => live && setLibraryBooks(null));
    return () => {
      live = false;
    };
  }, [picked]);

  const pick = async () => {
    setMessage(null);
    setConfirmReplace(false);
    try {
      setPicked(await window.trifold.campaigns.choosePackage());
    } catch (err) {
      setMessage(failed(err));
    }
  };

  const importAs = async (file: CampaignPackageInfo, mode: CampaignPackageMode) => {
    setBusy(true);
    setMessage(null);
    try {
      // Nothing waiting to save may land on top of a replaced campaign.
      await flushPendingSaves();
      const open = useCampaignStore.getState().current?.campaign.id;
      const result = await window.trifold.campaigns.importPackage(file.path, mode, {
        characterContent: content,
      });
      // The open campaign replaced in place: its fight and what the TV showed are of the old one.
      if (result.campaign.id === open) campaignRewritten();
      setPicked(null);
      setConfirmReplace(false);
      setMessage(done(resultText(result)));
      await useCampaignStore.getState().load();
      // The shell keeps the consoles it read at start; give it the one the file carried.
      await useAppStore.getState().load();
      const slug = result.campaign.slug;
      const layout = useAppStore.getState().library?.settings?.workspace.consoles[slug];
      if (layout) useShellStore.setState((s) => ({ consoles: { ...s.consoles, [slug]: layout } }));
    } catch (err) {
      setMessage(failed(err));
    } finally {
      setBusy(false);
    }
  };

  const m = picked?.manifest?.campaign;
  // Books the file's setting relies on that this Library does not have.
  const missing = libraryBooks
    ? booksMissing(content, m?.sharedBooks ?? [], libraryBooks)
    : { listed: [], shared: [] };
  const setting = picked && !picked.problem && (
    <>
      <CharacterContentPicker value={content} onChange={setContent} name="import-campaign" />
      {missing.listed.length > 0 && (
        <p className="warn-text small" role="note" data-testid="import-missing-listed">
          Players can’t build from {joinNames(missing.listed)} until{' '}
          {missing.listed.length === 1 ? 'it is' : 'they are'} in your Library.
        </p>
      )}
      {missing.shared.length > 0 && (
        <p className="warn-text small" role="note" data-testid="import-missing-shared">
          Shared with players, but not in your Library: {joinNames(missing.shared)}.{' '}
          {missing.shared.length === 1 ? 'It is' : 'They are'} shared once you import{' '}
          {missing.shared.length === 1 ? 'it' : 'them'}.
        </p>
      )}
    </>
  );
  const panel =
    picked || message ? (
      <div className="card campaign-panel" data-testid="campaign-package" role="status">
        {picked?.problem && (
          <div className="banner error wraps" role="alert">
            <span>
              {picked.name}: {picked.problem}
            </span>
            <button type="button" className="btn small" onClick={() => setPicked(null)}>
              Dismiss
            </button>
          </div>
        )}
        {picked && !picked.problem && (
          <>
            <p>
              <strong>{m?.name ?? picked.name}</strong>
              <span className="muted small">
                {' '}
                · {plural(m?.pcs ?? 0, 'PC card')} ·{' '}
                {m?.options.state === 'fresh' ? 'fresh start' : 'as it was'}
                {picked.manifest?.counts.homebrew
                  ? ` · ${plural(picked.manifest.counts.homebrew, 'homebrew record')}`
                  : ''}
              </span>
            </p>
            {setting}
            {picked.existing ? (
              <>
                <p className="muted small">
                  This Library already has {picked.existing.name}. Replace it with the file&apos;s
                  version, or import a copy beside it.
                </p>
                <div className="row">
                  {confirmReplace ? (
                    <InlineConfirm
                      name={picked.existing.name}
                      verb="Replace"
                      question={`Replace ${picked.existing.name} with the file's version? A backup is written first.`}
                      onConfirm={() => void importAs(picked, 'replace')}
                      onKeep={() => setConfirmReplace(false)}
                    />
                  ) : (
                    <>
                      <span className="spacer" />
                      <button type="button" className="btn" onClick={() => setPicked(null)}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => setConfirmReplace(true)}
                      >
                        Replace…
                      </button>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={busy}
                        onClick={() => void importAs(picked, 'copy')}
                      >
                        Import as a copy
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <div className="row">
                <span className="spacer" />
                <button type="button" className="btn" onClick={() => setPicked(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() => void importAs(picked, 'new')}
                >
                  Import
                </button>
              </div>
            )}
          </>
        )}
        {/* A failure shows with the file still picked, so it can be tried again. */}
        {message?.failed && (
          <ResultMessage
            result={message}
            onDismiss={() => setMessage(null)}
            testId="campaign-package-result"
          />
        )}
        {message && !message.failed && !picked && (
          <div className="row">
            <span className="muted small" data-testid="campaign-package-result">
              {message.text}
            </span>
            <span className="spacer" />
            <button type="button" className="btn small" onClick={() => setMessage(null)}>
              Dismiss
            </button>
          </div>
        )}
      </div>
    ) : null;
  return { pick, busy, panel };
}
