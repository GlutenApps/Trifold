import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { EVENT_CHANNELS, type SharingOverview } from '@trifold/api';
import {
  booksInCollections,
  campaignBooks,
  characterContentOf,
  contentScope,
  reviewBooks,
  sharedSourceId,
  type BookCollection,
  type BookReview,
  type ContentClause,
} from '@trifold/rules';
import type { Campaign, JoinedCampaign, Source } from '@trifold/schema';
import type { ApiContext } from '../api';
import { errorMessage } from '../log';
import type { ImportContext } from './importXml';

/**
 * What the `sources`, `books` and `compendium` namespaces share (`sourcesApi.ts`, `booksApi.ts`
 * and `api.ts`): the import lock, the after-change hooks, a file's review, and the scope a
 * search is read in. `createApi` makes one set and hands it to each, because the lock and the
 * caches are one per app.
 */

/** A search's scope for a content set (ADR 0086), worked out from the campaign it is for. */
export interface ContentSearchScope {
  contentClauses: ContentClause[] | null;
  campaignSourceId: string | null;
  campaignId: string | null;
  campaignBookKeys: string[] | null;
}

/** The whole Library: no campaign's sources, every book. */
export const WHOLE_LIBRARY: ContentSearchScope = {
  contentClauses: null,
  campaignSourceId: null,
  campaignId: null,
  campaignBookKeys: null,
};

/** The campaign a content set is read for: the GM's own, or one a player joined. */
export type ContentScopeFor =
  | {
      role: 'gm';
      campaign: Pick<Campaign, 'id' | 'preferredEdition' | 'allowLegacy' | 'settings'>;
      /** The Library's collections (ADR 0062). */
      collections: readonly BookCollection[];
    }
  | {
      role: 'player';
      joined: Pick<
        JoinedCampaign,
        'campaignId' | 'preferredEdition' | 'allowLegacy' | 'characterContent'
      >;
      /** The joined campaign's shared records that are the GM's homebrew, by id. */
      homebrewIds: readonly string[];
    };

/**
 * The scope of a search for a campaign's content set (ADR 0086). A GM reads what the campaign
 * shares, its collections' books included, within the books the campaign uses; a player reads
 * the joined campaign's shared source. Null is a campaign this Library no longer has, whose
 * character reads the whole Library.
 */
export function contentSearchScope(found: ContentScopeFor | null): ContentSearchScope {
  if (!found) return WHOLE_LIBRARY;
  if (found.role === 'gm') {
    const { campaign, collections } = found;
    const shared = campaign.settings.shared;
    return {
      contentClauses: contentScope(characterContentOf(campaign.settings), {
        role: 'gm',
        edition: campaign.preferredEdition === '2014' ? '2014' : '2024',
        allowLegacy: campaign.allowLegacy,
        shared: {
          sourceIds: shared.sourceIds,
          bookKeys: [
            ...new Set([
              ...shared.bookKeys,
              ...booksInCollections(collections, shared.collectionIds),
            ]),
          ],
        },
        homebrewIds: shared.homebrewIds,
      }),
      campaignSourceId: null,
      campaignId: campaign.id,
      campaignBookKeys: campaignBooks(collections, campaign.id),
    };
  }
  const j = found.joined;
  return {
    contentClauses: contentScope(characterContentOf(j), {
      role: 'player',
      edition: j.preferredEdition === '2014' ? '2014' : '2024',
      allowLegacy: j.allowLegacy ?? true,
      sharedSourceId: sharedSourceId(j.campaignId),
      homebrewIds: found.homebrewIds,
    }),
    campaignSourceId: sharedSourceId(j.campaignId),
    campaignId: null,
    campaignBookKeys: null,
  };
}

/** How long a campaign's scope is held, in milliseconds. */
const SCOPE_HELD_MS = 2000;

export type SourcesContext = Pick<
  ApiContext,
  'session' | 'joined' | 'table' | 'windows' | 'logger'
>;

export type SourcesHelpers = ReturnType<typeof createSourcesHelpers>;

export function createSourcesHelpers(ctx: SourcesContext) {
  /**
   * The source the compendium is scoped to besides the ones every campaign sees: the open
   * campaign's own creatures (ADR 0035), or the open joined campaign's shared content (ADR 0060).
   */
  const scopeSourceId = () => ctx.session.openCampaignSourceId() ?? ctx.joined.openSharedSourceId();

  /** Shared sources and homebrew across every campaign (ADR 0060). */
  const sharingOverview = async (): Promise<SharingOverview> => {
    const bySource: Record<string, string[]> = {};
    const byCollection: Record<string, string[]> = {};
    const byBook: Record<string, string[]> = {};
    const homebrewByCampaign: Record<string, number> = {};
    for (const { campaign } of (await ctx.session.campaigns?.allCampaigns()) ?? []) {
      for (const id of campaign.settings.shared.sourceIds) {
        (bySource[id] ??= []).push(campaign.id);
      }
      for (const id of campaign.settings.shared.collectionIds) {
        (byCollection[id] ??= []).push(campaign.id);
      }
      for (const key of campaign.settings.shared.bookKeys) {
        (byBook[key] ??= []).push(campaign.id);
      }
      const homebrew = campaign.settings.shared.homebrewIds.length;
      if (homebrew > 0) homebrewByCampaign[campaign.id] = homebrew;
    }
    return { bySource, byCollection, byBook, homebrewByCampaign };
  };

  /** Whether a source's original file is kept, so Re-parse has something to read. */
  const canReparse = async (source: Source): Promise<boolean> => {
    const sources = ctx.session.sources;
    if (source.kind !== 'xml' || !sources) return false;
    try {
      await stat(join(sources.dirFor(source.id), source.filePath ?? 'original.xml'));
      return true;
    } catch {
      return false;
    }
  };

  /** The open campaign's books from the Library's collections (ADR 0062); null for every book. */
  const openCampaignBooks = () =>
    campaignBooks(ctx.session.store?.getSettings().collections ?? [], ctx.session.openCampaignId());

  // The builder asks a dozen searches at once for one campaign: read its setting once for them.
  const contentScopes = new Map<string, { at: number; scope: Promise<ContentSearchScope> }>();
  const contentScopeFor = (campaignId: string | null): Promise<ContentSearchScope> => {
    if (campaignId === null) return Promise.resolve(WHOLE_LIBRARY);
    const held = contentScopes.get(campaignId);
    if (held && Date.now() - held.at < SCOPE_HELD_MS) return held.scope;
    const scope = readContentScope(campaignId);
    contentScopes.set(campaignId, { at: Date.now(), scope });
    return scope;
  };
  const readContentScope = async (campaignId: string): Promise<ContentSearchScope> => {
    const collections = ctx.session.store?.getSettings().collections ?? [];
    const own = (await ctx.session.campaigns?.allCampaigns())?.find(
      (c) => c.campaign.id === campaignId,
    )?.campaign;
    if (own) return contentSearchScope({ role: 'gm', campaign: own, collections });
    const joined = await ctx.joined.contentContext(campaignId);
    if (!joined) return contentSearchScope(null);
    return contentSearchScope({
      role: 'player',
      // The campaign is the one asked for, whatever id its file carries.
      joined: { ...joined.joined, campaignId },
      homebrewIds: joined.homebrewIds,
    });
  };

  /**
   * A source or a book changed: a player's Trifold hears that its own copies may now stand in
   * for shared ones, or no longer do (ADR 0060), and a table looks again at what it shares.
   * Every change in the `sources` and `books` namespaces ends here, so neither is missed.
   */
  const sourcesChanged = (): void => {
    void ctx.joined.ownSourcesChanged();
    ctx.table.sharedChanged();
  };

  let importing = false;
  /**
   * The start of every import: refuses a second one while one runs, then gives what an import
   * works with. Call `holdImportLock` with nothing awaited in between.
   */
  const beginImport = () => {
    if (importing) throw new Error('An import is already running');
    const { store, sources, index } = ctx.session.require();
    return {
      store,
      sources,
      index,
      logger: ctx.logger,
      onProgress: (p) => ctx.windows.sendToConsole(EVENT_CHANNELS.importProgress, p),
    } satisfies ImportContext;
  };
  /**
   * Runs an import with the lock held and lets it go whatever happens. Unless `tellChanged` is
   * false, `sourcesChanged` follows; a caller with more to write first passes false and calls it
   * itself.
   */
  const holdImportLock = async <T>(work: () => Promise<T>, tellChanged = true): Promise<T> => {
    importing = true;
    try {
      return await work();
    } finally {
      importing = false;
      if (tellChanged) sourcesChanged();
    }
  };

  // An imported file's books and clashes (ADR 0028), read once per import of it.
  const reviews = new Map<string, BookReview>();
  const reviewSource = async (source: Source): Promise<BookReview | undefined> => {
    const repo = ctx.session.sources;
    if (!repo) return undefined;
    const cacheKey = `${source.id}:${source.importedAt}`;
    const cached = reviews.get(cacheKey);
    if (cached) return cached;
    try {
      const review = reviewBooks(await repo.readAllRecords(source.id));
      reviews.set(cacheKey, review);
      return review;
    } catch (err) {
      ctx.logger.warn(`could not review the books in source ${source.id}: ${errorMessage(err)}`);
      return undefined;
    }
  };

  return {
    scopeSourceId,
    sharingOverview,
    canReparse,
    openCampaignBooks,
    contentScopeFor,
    sourcesChanged,
    beginImport,
    holdImportLock,
    reviewSource,
  };
}
