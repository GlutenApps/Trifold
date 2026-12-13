import { dialog } from 'electron';
import type { TrifoldApi } from '@trifold/api';
import { pickedPath, safeFileName } from '../dialogs';
import { markLibraryChoices, syncIndex } from '../index/sync';
import type { SourcesContext, SourcesHelpers } from './apiHelpers';
import { canLimitToCampaigns } from './campaignScope';
import { planXmlExport, writeXmlExport } from './exportXml';
import { importXmlSource, isStale, reimportSource } from './importXml';

/**
 * The `sources` namespace: the imported files and bundled documents of Library › Compendium ›
 * Sources, backed by `SourceCatalog`, `SourceRepository` and the XML importer. Every change
 * ends in `sourcesChanged` (`apiHelpers.ts`).
 */
export function createSourcesApi(
  ctx: Pick<SourcesContext, 'session' | 'joined' | 'logger'>,
  helpers: Pick<
    SourcesHelpers,
    | 'beginImport'
    | 'holdImportLock'
    | 'canReparse'
    | 'reviewSource'
    | 'sharingOverview'
    | 'sourcesChanged'
  >,
): Pick<TrifoldApi, 'sources'> {
  const { beginImport, holdImportLock, canReparse, reviewSource, sharingOverview, sourcesChanged } =
    helpers;
  return {
    sources: {
      async list() {
        const catalog = ctx.session.catalog;
        if (!catalog) return [];
        const out = [];
        for (const s of await catalog.list()) {
          if (s.kind === 'campaign') continue;
          // Shared content (ADR 0060) is listed only for the joined campaign that is open, so
          // its compendium can filter by it. It is nobody's to manage: read-only, like the SRD.
          if (s.kind === 'shared' && s.id !== ctx.joined.openSharedSourceId()) continue;
          const bundled = s.kind === 'srd' || s.kind === 'homebrew' || s.kind === 'shared';
          out.push({
            ...s,
            // Only a file whose original is kept can be parsed again; one that came in with a
            // campaign has none, so it is not offered, however old its parser.
            stale: !bundled && isStale(s) && (await canReparse(s)),
            bundled,
            ...(bundled ? {} : { review: await reviewSource(s) }),
          });
        }
        return out;
      },
      async chooseFile() {
        const result = await dialog.showOpenDialog({
          title: 'Import a Game Master compendium XML file',
          properties: ['openFile'],
          filters: [
            { name: 'Game Master compendium XML', extensions: ['xml'] },
            { name: 'All files', extensions: ['*'] },
          ],
        });
        return pickedPath(result);
      },
      async importFile(path) {
        const context = beginImport();
        return holdImportLock(() => importXmlSource(context, path));
      },
      async setEdition2024Books(sourceId, books) {
        const context = beginImport();
        return holdImportLock(() => reimportSource(context, sourceId, books));
      },
      async reimport(sourceId) {
        const context = beginImport();
        return holdImportLock(() => reimportSource(context, sourceId));
      },
      async setEnabled(sourceId, enabled) {
        const { store, sources, bundled, index } = ctx.session.require();
        if (bundled.has(sourceId)) {
          // Read when its turn comes, so two switches flipped together both count.
          await store.updateSettings((s) => {
            const disabled = s.disabledSourceIds.filter((id) => id !== sourceId);
            return { disabledSourceIds: enabled ? disabled : [...disabled, sourceId] };
          });
          index.setSourceEnabled(sourceId, enabled);
          const updated = bundled
            .sources(store.getSettings().disabledSourceIds)
            .find((s) => s.id === sourceId);
          if (!updated) throw new Error(`Bundled source ${sourceId} not found`);
          sourcesChanged();
          return updated;
        }
        const source = await sources.get(sourceId);
        if (!source) throw new Error(`Source ${sourceId} not found`);
        const next = { ...source, enabled };
        await sources.write(next);
        index.setSourceEnabled(sourceId, enabled);
        // A file switched off no longer stands in for shared copies, and one switched on does.
        markLibraryChoices(index, store);
        sourcesChanged();
        return next;
      },
      async setCampaigns(sourceId, campaignIds) {
        const { sources, bundled, index } = ctx.session.require();
        const source = bundled.has(sourceId) ? null : await sources.get(sourceId);
        if (!source || !canLimitToCampaigns(source, false)) {
          throw new Error('Only an imported file can be limited to some campaigns');
        }
        if (campaignIds && campaignIds.length === 0) {
          throw new Error('Choose at least one campaign, or every campaign');
        }
        const next = { ...source, campaignIds: campaignIds ? [...new Set(campaignIds)] : null };
        await sources.write(next);
        index.setSourceCampaigns(sourceId, next.campaignIds);
        sourcesChanged();
        return next;
      },
      async sharing() {
        return sharingOverview();
      },
      async remove(sourceId) {
        const { sources, bundled, index } = ctx.session.require();
        if (bundled.has(sourceId))
          throw new Error('Bundled SRD content can be switched off but not removed');
        await sources.remove(sourceId);
        index.removeSource(sourceId);
        sourcesChanged();
        ctx.logger.info(`source ${sourceId} removed`);
      },
      async exportPreview(sourceId) {
        return (await planXmlExport(ctx.session.require().catalog, sourceId)).preview;
      },
      async exportXml(sourceId, name) {
        const plan = await planXmlExport(ctx.session.require().catalog, sourceId);
        const result = await dialog.showSaveDialog({
          title: 'Export as compendium XML',
          defaultPath: `${safeFileName(name || plan.source.name)}.xml`,
          filters: [{ name: 'Compendium XML', extensions: ['xml'] }],
        });
        if (result.canceled || !result.filePath) return null;
        const { written, renamed } = await writeXmlExport(plan, result.filePath);
        ctx.logger.info(
          `source ${sourceId} exported as compendium XML, ${plan.records.length} records`,
        );
        return { path: result.filePath, written, renamed };
      },
      async rebuildIndex() {
        const { store, catalog, index } = ctx.session.require();
        return syncIndex(index, catalog, store, ctx.logger, true);
      },
      async attribution() {
        return ctx.session.bundled.attribution();
      },
    },
  };
}
