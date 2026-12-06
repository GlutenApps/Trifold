import type { TrifoldApi } from '@trifold/api';
import { markLibraryChoices } from '../index/sync';
import type { SourcesContext, SourcesHelpers } from './apiHelpers';
import { listBooks, with2024Books, withBookSettings } from './books';
import { deleteBooks, settingsWithoutBooks } from './deleteBooks';
import { reimportSource } from './importXml';

/**
 * The `books` namespace (ADR 0061): the books in the imported files, their settings, which
 * rules they follow, sharing them with campaigns, and deleting them (ADR 0065). Every change
 * ends in `sourcesChanged` (`apiHelpers.ts`).
 */
export function createBooksApi(
  ctx: Pick<SourcesContext, 'session' | 'logger'>,
  helpers: Pick<
    SourcesHelpers,
    'beginImport' | 'holdImportLock' | 'canReparse' | 'sharingOverview' | 'sourcesChanged'
  >,
): Pick<TrifoldApi, 'books'> {
  const { beginImport, holdImportLock, canReparse, sharingOverview, sourcesChanged } = helpers;
  return {
    books: {
      async shareCollection(collectionId, campaignIds) {
        const repo = ctx.session.requireCampaigns();
        const wanted = new Set(campaignIds);
        for (const { slug, campaign } of await repo.allCampaigns()) {
          const has = campaign.settings.shared.collectionIds.includes(collectionId);
          const want = wanted.has(campaign.id);
          if (has === want) continue;
          await repo.updateCampaignOf(slug, (c) => ({
            settings: {
              ...c.settings,
              shared: {
                ...c.settings.shared,
                collectionIds: want
                  ? [...c.settings.shared.collectionIds, collectionId]
                  : c.settings.shared.collectionIds.filter((id) => id !== collectionId),
              },
            },
          }));
        }
        sourcesChanged();
        return sharingOverview();
      },
      async share(keys, campaignId, share) {
        const repo = ctx.session.requireCampaigns();
        for (const { slug, campaign } of await repo.allCampaigns()) {
          if (campaign.id !== campaignId) continue;
          await repo.updateCampaignOf(slug, (c) => {
            const current = c.settings.shared.bookKeys;
            const bookKeys = share
              ? [...new Set([...current, ...keys])]
              : current.filter((k) => !keys.includes(k));
            return { settings: { ...c.settings, shared: { ...c.settings.shared, bookKeys } } };
          });
        }
        sourcesChanged();
        return sharingOverview();
      },
      async list() {
        const { index, store } = ctx.session.require();
        return listBooks(index, store.getSettings().books);
      },
      async update(keys, patch) {
        const { index, store } = ctx.session.require();
        // Read when its turn comes, so two books starred together both count.
        const { books } = await store.updateSettings((s) => ({
          books: withBookSettings(s.books, keys, patch),
        }));
        index.applyBookSettings(books);
        sourcesChanged();
        return listBooks(index, books);
      },
      async setRules(keys, use2024) {
        const context = beginImport();
        const { store, sources, index } = context;
        const wanted = new Set(keys);
        const affected = listBooks(index, store.getSettings().books).filter((b) =>
          wanted.has(b.key),
        );
        // A file's unnamed records have no book to mark.
        const named = affected.filter((b) => !b.unnamed);
        const fileIds = [...new Set(named.flatMap((b) => b.files.map((f) => f.id)))];
        await holdImportLock(async () => {
          for (const id of fileIds) {
            const source = await sources.get(id);
            if (!source || !(await canReparse(source))) continue;
            const names = named.filter((b) => b.files.some((f) => f.id === id)).map((b) => b.name);
            const next = with2024Books(source.edition2024Books, names, use2024);
            if (JSON.stringify(next) === JSON.stringify(source.edition2024Books)) continue;
            await reimportSource(context, id, next);
          }
        });
        index.applyBookSettings(store.getSettings().books);
        return listBooks(index, store.getSettings().books);
      },
      async delete(keys) {
        const { store, sources, index } = beginImport();
        const wanted = new Set(keys);
        const before = listBooks(index, store.getSettings().books).filter((b) => wanted.has(b.key));
        const fileIds = [...new Set(before.flatMap((b) => b.files.map((f) => f.id)))];
        // What follows a delete is told once the settings are written, not when the lock goes.
        const result = await holdImportLock(
          () => deleteBooks({ sources, index }, keys, fileIds),
          false,
        );
        const stillListed = new Set(listBooks(index, store.getSettings().books).map((b) => b.key));
        await store.updateSettings((settings) =>
          settingsWithoutBooks(settings, {
            keys,
            stillListed,
            files: result.files,
            removedFiles: result.removedFiles,
          }),
        );
        markLibraryChoices(index, store);
        // A player's own copies may have gone, and what a table shares may have held those books.
        sourcesChanged();
        ctx.logger.info(
          `deleted ${keys.length} book(s): ${result.records} records, ${result.removedFiles.length} file(s) emptied and removed`,
        );
        return listBooks(index, store.getSettings().books);
      },
    },
  };
}
