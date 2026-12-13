import { InlineConfirm } from '../shell/InlineConfirm';
import { useEffect, useMemo, useState } from 'react';
import type {
  BookSummary,
  CampaignSummary,
  ImportReport,
  SharingOverview,
  SourceSummary,
  XmlExportPreview,
  XmlExportResult,
} from '@trifold/api';
import { errorMessage } from '@trifold/schema';
import { sourceOrder } from '@trifold/rules';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { useSourcesStore } from '../../stores/sourcesStore';
import { Icon } from '../shell/icons';
import { SubTabs } from '../shell/SubTabs';
import { BooksView } from './BooksView';
import { DuplicatesView } from './DuplicatesView';
import { formatWhen, joinNames, kindCount, plural } from '../../format';

/**
 * The Sources card, shown under Library › Compendium › Sources (DESIGN.md §6.1), with three tabs:
 * Books (ADR 0061), Files and Duplicates (ADR 0063). Files is housekeeping for what was imported
 * (ADR 0067): each source's on switch, record counts, import warnings, Re-parse when the parser
 * has moved on, Export as compendium XML (DATA-FORMATS.md §2.15) and Remove. Rules, sharing and where books show are set on books. Importing runs
 * in main and reports progress over the `importProgress` event (its button is in the page
 * header, ADR 0025).
 */

/** "14 monsters and 3 spells appear twice in this file…", or null when nothing clashes. */
function clashLine(source: SourceSummary): string | null {
  const entries = Object.entries(source.review?.duplicates ?? {}).filter(([, n]) => (n ?? 0) > 0);
  if (entries.length === 0) return null;
  const total = entries.reduce((sum, [, n]) => sum + (n ?? 0), 0);
  const parts = entries.map(([kind, n]) => kindCount(kind, n ?? 0));
  return `${joinNames(parts)} ${total === 1 ? 'appears' : 'appear'} twice in this file, and nothing marks which copy uses 2024 rules.`;
}

/** What the Library's homebrew is shared in, for its row. */
function homebrewSharedLine(
  campaigns: readonly CampaignSummary[],
  sharing: SharingOverview | null,
): string | null {
  const parts = campaigns
    .filter((c) => (sharing?.homebrewByCampaign[c.id] ?? 0) > 0)
    .map((c) => `${sharing!.homebrewByCampaign[c.id]!} in ${c.name}`);
  return parts.length ? `Shared with players: ${parts.join(', ')}` : null;
}

/** "Only in Silt Springs" for a file limited to some campaigns (ADR 0036), else null. */
function limitedLine(
  source: Pick<SourceSummary, 'campaignIds'>,
  campaigns: readonly CampaignSummary[],
): string | null {
  if (!source.campaignIds) return null;
  const names = campaigns.filter((c) => source.campaignIds!.includes(c.id)).map((c) => c.name);
  return names.length === 0 ? 'In no campaign' : `Only in ${names.join(', ')}`;
}
/** What the last import did, for the line above the lists: "Imported Field Guide: 14 monsters, 1 class in 0.4 s". */
export function importReportLine(report: ImportReport): string {
  if (report.status === 'unchanged') return `${report.name} is already imported and unchanged.`;
  const verb = report.status === 'updated' ? 'Updated' : 'Imported';
  const counted =
    Object.entries(report.counts)
      .filter(([, n]) => (n ?? 0) > 0)
      .map(([k, n]) => kindCount(k, n ?? 0))
      .join(', ') || 'no records';
  const diff = report.diff
    ? ` (${report.diff.added} added, ${report.diff.changed} changed, ${report.diff.removed} removed)`
    : '';
  const warned =
    report.warnings.length > 0 ? ` · ${plural(report.warnings.length, 'warning')}` : '';
  return `${verb} ${report.name}: ${counted} in ${(report.durationMs / 1000).toFixed(1)} s${diff}${warned}`;
}

/** "14 monsters and 3 spells", or "no records". */
function kindsLine(counts: Partial<Record<string, number>>): string {
  const parts = Object.entries(counts)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([k, n]) => kindCount(k, n ?? 0));
  return parts.length ? joinNames(parts) : 'no records';
}

/** What an export wrote, for the line under its row. */
export function exportedLine(result: XmlExportResult, preview: XmlExportPreview): string {
  const left = Object.values(preview.leftOut).reduce((sum, n) => sum + (n ?? 0), 0);
  return [
    `Exported ${kindsLine(result.written)} to ${result.path}.`,
    left > 0 &&
      `${kindsLine(preview.leftOut)} left out: the XML format has no place for ${left === 1 ? 'it' : 'them'}.`,
    result.renamed > 0 &&
      `${plural(result.renamed, 'record')} shared a name with another and ${result.renamed === 1 ? 'was' : 'were'} numbered.`,
  ]
    .filter(Boolean)
    .join(' ');
}

/** The warning before exporting user content (DESIGN.md §8). */
function userContentLine(preview: XmlExportPreview): string {
  const { records, sources } = preview.userContent;
  const from = sources.length ? ` from ${joinNames(sources)}` : '';
  return `${plural(records, 'record')} ${records === 1 ? 'is' : 'are'} content you imported${from}, not the SRD. Share the file only where its licence allows.`;
}

function counts(source: SourceSummary): string {
  const entries = Object.entries(source.recordCounts).filter(([, n]) => (n ?? 0) > 0);
  if (entries.length === 0) return 'no records';
  return entries.map(([k, n]) => kindCount(k, n ?? 0)).join(', ');
}

function SourceRow({
  source,
  campaigns,
  sharing,
  onShowBooks,
}: {
  source: SourceSummary;
  /** What every campaign shares with its players (ADR 0060); null until read. */
  sharing: SharingOverview | null;
  /** Every campaign in the Library, for the campaigns a limited file shows in (ADR 0036). */
  campaigns: readonly CampaignSummary[];
  /** Opens the Books tab, where rules and sharing are set. */
  onShowBooks(): void;
}) {
  const setEnabled = useSourcesStore((s) => s.setEnabled);
  const remove = useSourcesStore((s) => s.remove);
  const reimport = useSourcesStore((s) => s.reimport);
  const importing = useSourcesStore((s) => s.importing);
  const setCampaigns = useSourcesStore((s) => s.setCampaigns);
  const [showWarnings, setShowWarnings] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  // Export as compendium XML: the preview while its user-content warning waits, then what it wrote.
  const [exportWarning, setExportWarning] = useState<XmlExportPreview | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const writeXml = async (preview: XmlExportPreview) => {
    setExportWarning(null);
    setExporting(true);
    try {
      const result = await window.trifold.sources.exportXml(source.id);
      if (result) setExported(exportedLine(result, preview));
    } catch (err) {
      useSourcesStore.setState({ error: `Export failed: ${errorMessage(err)}` });
    } finally {
      setExporting(false);
    }
  };
  const startExport = async () => {
    setExported(null);
    try {
      const preview = await window.trifold.sources.exportPreview(source.id);
      if (preview.userContent.records > 0) setExportWarning(preview);
      else await writeXml(preview);
    } catch (err) {
      useSourcesStore.setState({ error: `Export failed: ${errorMessage(err)}` });
    }
  };
  const clash = clashLine(source);
  // A campaign file's stat blocks start in their campaign only (ADR 0036); the DM can widen it.
  const limited = !source.bundled && source.kind === 'xml' ? limitedLine(source, campaigns) : null;
  const widen = async () => {
    // The open campaign's lists may gain this file's records.
    if (await setCampaigns(source.id, null)) void useCompendiumStore.getState().search();
  };

  return (
    <div className="source-row" data-testid="source-row" data-source-id={source.id}>
      <div className="row">
        <label>
          <input
            type="checkbox"
            checked={source.enabled}
            onChange={(e) => void setEnabled(source.id, e.target.checked)}
          />
          <strong>{source.name}</strong>
        </label>
        {source.kind === 'homebrew' ? (
          <span className="badge">your own</span>
        ) : source.bundled ? (
          <span className="badge">bundled SRD</span>
        ) : (
          <span className="badge">{source.kind}</span>
        )}
        {source.license.nonSrd && <span className="badge">user content</span>}
        {source.stale && <span className="badge warn">parser updated</span>}
        <span className="muted">
          {counts(source)}
          {source.warnings.length > 0 && ` · ${plural(source.warnings.length, 'warning')}`}
        </span>
        <span className="spacer" />
        {confirmRemove ? (
          <InlineConfirm
            name={source.name}
            verb="Remove"
            onConfirm={() => void remove(source.id)}
            onKeep={() => setConfirmRemove(false)}
          />
        ) : exportWarning ? (
          <InlineConfirm
            name={source.name}
            verb="Export"
            question="Export user content?"
            action="Export…"
            tone="primary"
            keep="Cancel"
            onConfirm={() => void writeXml(exportWarning)}
            onKeep={() => setExportWarning(null)}
          />
        ) : (
          <span className="row-actions">
            {source.stale && (
              <button
                type="button"
                className="chrome-btn xs"
                title="Re-parse with the updated parser"
                aria-label={`Re-parse ${source.name}`}
                disabled={importing}
                onClick={() => void reimport(source.id)}
              >
                <Icon name="refresh" />
              </button>
            )}
            {source.warnings.length > 0 && (
              <button
                type="button"
                className={`chrome-btn xs${showWarnings ? ' on' : ''}`}
                title={
                  showWarnings
                    ? 'Hide the import warnings'
                    : `${plural(source.warnings.length, 'import warning')}: show`
                }
                aria-label={`Warnings for ${source.name}`}
                aria-pressed={showWarnings}
                onClick={() => setShowWarnings((v) => !v)}
              >
                <Icon name="warning" />
              </button>
            )}
            <button
              type="button"
              className="chrome-btn xs"
              title="Export as compendium XML, for the other apps"
              aria-label={`Export ${source.name} as XML`}
              disabled={exporting}
              onClick={() => void startExport()}
            >
              <Icon name="export" />
            </button>
            {!source.bundled && (
              <button
                type="button"
                className="chrome-btn xs danger"
                title="Remove this source"
                aria-label={`Remove ${source.name}`}
                onClick={() => setConfirmRemove(true)}
              >
                <Icon name="trash" />
              </button>
            )}
          </span>
        )}
      </div>
      <p className="muted small">
        {source.kind === 'homebrew'
          ? 'Records you made or copied with New homebrew and Edit'
          : `${source.bundled ? 'Snapshot taken' : 'Imported'} ${formatWhen(source.importedAt)} · default edition ${source.defaultEdition}`}
        {source.kind === 'homebrew' && homebrewSharedLine(campaigns, sharing) && (
          <span data-testid="source-shared"> · {homebrewSharedLine(campaigns, sharing)}</span>
        )}
      </p>
      {limited && (
        <p className="row source-limited" data-testid="source-campaigns">
          <span className="muted small">{limited}</span>
          <button
            type="button"
            className="btn small"
            aria-label={`Use ${source.name} in every campaign`}
            onClick={() => void widen()}
          >
            Use in every campaign
          </button>
        </p>
      )}
      {clash && (
        <p className="source-clash" data-testid="source-clash">
          <span>⚠ {clash}</span>
          <button type="button" className="btn small" onClick={onShowBooks}>
            Mark rules on Books…
          </button>
        </p>
      )}
      {exportWarning && (
        <p className="source-clash" data-testid="export-warning">
          <span>⚠ {userContentLine(exportWarning)}</span>
        </p>
      )}
      {exported && (
        <p className="muted small" data-testid="source-exported">
          {exported}
        </p>
      )}
      {showWarnings && <pre className="source-text warnings">{source.warnings.join('\n')}</pre>}
    </div>
  );
}

export function SourcesCard({
  onBrowse = () => undefined,
}: {
  /** Opens the compendium limited to one book (ADR 0061). */
  onBrowse?(book: BookSummary): void;
} = {}) {
  const [tab, setTab] = useState<'books' | 'files' | 'duplicates'>('books');
  // What a GM shared with a joined campaign (ADR 0060) is not this Library's to manage.
  const all = useSourcesStore((s) => s.sources);
  const sources = useMemo(() => all.filter((s) => s.kind !== 'shared'), [all]);
  const importing = useSourcesStore((s) => s.importing);
  const progress = useSourcesStore((s) => s.progress);
  const lastReport = useSourcesStore((s) => s.lastReport);
  const error = useSourcesStore((s) => s.error);
  const load = useSourcesStore((s) => s.load);
  const setProgress = useSourcesStore((s) => s.setProgress);
  const clearError = useSourcesStore((s) => s.clearError);
  // The default order (ADR 0027): homebrew, imported files, then the SRD, 2024 first. Which copy
  // of a record answers is now set by starring books (ADR 0061), not by this list.
  const order = sourceOrder(sources, []);
  const ranked = [...sources].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const files = ranked.filter((s) => !s.bundled && s.kind !== 'homebrew');
  // What every campaign shares with its players (ADR 0060), so each row can say and change it.
  const [sharing, setSharing] = useState<SharingOverview | null>(null);
  useEffect(() => {
    let stale = false;
    void window.trifold.sources
      .sharing()
      .then((overview) => {
        if (!stale) setSharing(overview);
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [sources]);
  // The shell loads the campaign list and keeps it current (AppShell, libraryChange).
  const campaigns = useCampaignStore((s) => s.campaigns);
  useEffect(() => {
    void load();
    return window.trifold.on('importProgress', setProgress);
  }, [load, setProgress]);

  const percent =
    progress &&
    progress.totalBytes > 0 &&
    (progress.phase === 'hashing' || progress.phase === 'parsing')
      ? Math.round((progress.bytesRead / progress.totalBytes) * 100)
      : null;

  const reportLine = lastReport ? importReportLine(lastReport) : null;

  return (
    <div className="card">
      <p className="muted">
        Bundled SRD content ships with the app. You can add compendium XML files in the format the
        Game Master and Fight Club apps use; they stay in this Library and are never sent anywhere.
      </p>
      {error && (
        <div className="banner error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn small" onClick={clearError}>
            Dismiss
          </button>
        </div>
      )}
      {importing && (
        <p className="muted" data-testid="import-progress">
          {progress
            ? `${progress.phase}${percent !== null ? ` ${percent}%` : ''}${progress.records ? ` · ${progress.records} records` : ''}`
            : 'starting…'}
        </p>
      )}
      {reportLine && (
        <p className="muted" data-testid="import-report">
          {reportLine}
        </p>
      )}
      <SubTabs
        label="Sources"
        tabs={[
          { id: 'books', label: 'Books' },
          { id: 'files', label: `Files (${ranked.length})` },
          { id: 'duplicates', label: 'Duplicates' },
        ]}
        active={tab}
        onSelect={(id) => setTab(id)}
      />
      {tab === 'duplicates' ? (
        <DuplicatesView />
      ) : tab === 'books' ? (
        <BooksView
          files={files}
          onBrowse={onBrowse}
          campaigns={campaigns}
          sharing={sharing}
          onShared={setSharing}
        />
      ) : sources.length === 0 ? (
        <p className="muted">No sources yet.</p>
      ) : (
        <>
          <p className="muted small" data-testid="files-hint">
            What you imported, and what ships with Trifold: switch a file on or off, re-parse it,
            read its import warnings, export it as XML for the other apps, or remove it. Rules,
            sharing, stars and collections are set on the Books tab.
          </p>
          <div className="source-list">
            {ranked.map((s) => (
              <SourceRow
                key={s.id}
                source={s}
                campaigns={campaigns}
                sharing={sharing}
                onShowBooks={() => setTab('books')}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
