import type {
  CampaignSettings,
  CharacterContent,
  CharacterContentBook,
  SheetRefFrom,
  SourceKind,
} from '@trifold/schema';
import { SHARED_SOURCE_PREFIX } from './table/statBlock';

/**
 * Player Character Content (ADR 0086): what a campaign's characters are built from. Pure helpers
 * for the setting, and the content set it gives (`contentScope`), which main turns into a search
 * filter for the builder, Level up and the rules check.
 */

/** The SRDs an Only these books list can name, by the bundled sources' ids. */
export const SRD_BOOKS: readonly CharacterContentBook[] = [
  { kind: 'srd', key: 'srd-2024', name: 'SRD 5.2.1' },
  { kind: 'srd', key: 'srd-2014', name: 'SRD 5.1' },
];

/** The GM's shared homebrew, as one entry on an Only these books list. */
export const SHARED_HOMEBREW: CharacterContentBook = {
  kind: 'homebrew',
  key: 'homebrew',
  name: 'Shared homebrew',
};

export const DEFAULT_CHARACTER_CONTENT: CharacterContent = {
  mode: 'sharedAndOwn',
  books: [],
  letPlayersAsk: false,
};

/**
 * Whether a campaign's players may ask for options outside its setting (ADR 0086): Let players ask
 * for anything else, which belongs to Only these books and is offered only there.
 */
export function asksAllowed(content: CharacterContent): boolean {
  return content.mode === 'onlyBooks' && content.letPlayersAsk;
}

/**
 * Where a record an option comes from was found (`SheetRef.from`, ADR 0086): the bundled SRD, a
 * joined campaign's shared content, homebrew, or the player's own imported book.
 */
export function refOrigin(record: {
  sourceId: string;
  sourceBook?: string | undefined;
  sharedFrom?: { sourceName: string } | undefined;
}): SheetRefFrom {
  const book = record.sourceBook?.trim();
  const named = (origin: SheetRefFrom['origin'], name?: string) =>
    name ? { origin, book: name.slice(0, 200) } : { origin };
  if (SRD_BOOKS.some((b) => b.key === record.sourceId)) return { origin: 'srd' };
  if (record.sourceId === 'homebrew') return { origin: 'homebrew' };
  if (record.sourceId.startsWith(SHARED_SOURCE_PREFIX))
    return named('shared', book || record.sharedFrom?.sourceName);
  return named('own', book);
}

/** A campaign's setting; the default for a campaign started before there was one. */
export function characterContentOf(
  settings: Pick<CampaignSettings, 'characterContent'> | undefined,
): CharacterContent {
  return settings?.characterContent ?? DEFAULT_CHARACTER_CONTENT;
}

/**
 * The books a campaign's setting relies on that a Library does not have (ADR 0086, on import),
 * by name: those on its Only these books list (when that is the setting), and those it shares.
 */
export function booksMissing(
  content: CharacterContent,
  sharedBooks: ReadonlyArray<{ key: string; name: string }>,
  libraryKeys: ReadonlySet<string>,
): { listed: string[]; shared: string[] } {
  const listed =
    content.mode === 'onlyBooks'
      ? content.books.filter((b) => b.kind === 'book' && !libraryKeys.has(b.key)).map((b) => b.name)
      : [];
  const shared = sharedBooks.filter((b) => !libraryKeys.has(b.key)).map((b) => b.name);
  return { listed, shared };
}

/**
 * One way a record can be in a content set: every part given must match (its source, its
 * source's kind, its book, or the record itself). A record is in the set when any clause matches.
 */
export interface ContentClause {
  sourceIds?: string[];
  sourceKinds?: SourceKind[];
  bookKeys?: string[];
  recordIds?: string[];
}

/** Where a content set is read: the GM's own campaign, or a campaign a player joined. */
export type ContentContext = {
  edition: '2024' | '2014';
  allowLegacy: boolean;
} & (
  | {
      role: 'gm';
      /** What the campaign shares: its books (collections' books included) and sources. */
      shared: { sourceIds: readonly string[]; bookKeys: readonly string[] };
      /** The campaign's shared homebrew records, by id. */
      homebrewIds: readonly string[];
    }
  | {
      role: 'player';
      /** The joined campaign's shared source (ADR 0060). */
      sharedSourceId: string;
      /** The records in it that are the GM's homebrew, by id. */
      homebrewIds: readonly string[];
    }
);

/** Imported books: a player's own copy, or the GM's. */
const BOOK_KINDS: SourceKind[] = ['xml', 'open5e'];

/** "The SRD" for a campaign (ADR 0086): its rules' SRD, and SRD 5.1 too with legacy options. */
export function campaignSrds(ctx: Pick<ContentContext, 'edition' | 'allowLegacy'>): string[] {
  return ctx.edition === '2014'
    ? ['srd-2014']
    : ctx.allowLegacy
      ? ['srd-2024', 'srd-2014']
      : ['srd-2024'];
}

/**
 * The content set a campaign's setting gives (ADR 0086), as clauses. A GM reads their own
 * Library's books for "own" (a pre-generated character is the GM's to build); a player reads the
 * campaign's shared source for "shared", and their own imported books and homebrew for "own".
 */
export function contentScope(content: CharacterContent, ctx: ContentContext): ContentClause[] {
  const homebrew: ContentClause[] = ctx.homebrewIds.length
    ? [{ recordIds: [...ctx.homebrewIds] }]
    : [];
  if (content.mode === 'onlyBooks') {
    const out: ContentClause[] = [];
    const srds = content.books.filter((b) => b.kind === 'srd').map((b) => b.key);
    if (srds.length) out.push({ sourceIds: srds });
    const books = content.books.filter((b) => b.kind === 'book').map((b) => b.key);
    if (books.length) {
      out.push({ sourceKinds: BOOK_KINDS, bookKeys: books });
      if (ctx.role === 'player') out.push({ sourceIds: [ctx.sharedSourceId], bookKeys: books });
    }
    if (content.books.some((b) => b.kind === 'homebrew')) out.push(...homebrew);
    return out;
  }
  const out: ContentClause[] = [{ sourceIds: campaignSrds(ctx) }];
  if (ctx.role === 'gm') {
    if (ctx.shared.bookKeys.length)
      out.push({ sourceKinds: BOOK_KINDS, bookKeys: [...ctx.shared.bookKeys] });
    if (ctx.shared.sourceIds.length) out.push({ sourceIds: [...ctx.shared.sourceIds] });
    out.push(...homebrew);
  } else {
    out.push({ sourceIds: [ctx.sharedSourceId] });
  }
  if (content.mode !== 'sharedOnly') out.push({ sourceKinds: BOOK_KINDS });
  if (content.mode === 'sharedOwnHomebrew') out.push({ sourceKinds: ['homebrew'] });
  return out;
}
