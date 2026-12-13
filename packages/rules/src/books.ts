import type { CampaignSettings, CompendiumRecord } from '@trifold/schema';
import { HOMEBREW_SOURCE_ID, isBundledSource, isCampaignSource, isSharedSource } from './sourceIds';

/**
 * Books (ADR 0061): the unit a GM manages on Library › Compendium › Sources. A book is named on
 * its records' Source lines (DATA-FORMATS.md §2.9); the same book imported in two files is one
 * book with two copies. Books are data from the imported files; Trifold names none itself.
 */

/**
 * A book's identity: its name lowercased, punctuation dropped, spaces collapsed. Unlike
 * `normalizeKey`, which drops bracketed edition tags from record names, a book keeps what is in
 * its brackets, so a book's 2014 and 2025 printings, or a third-party book that shares a title,
 * stay apart.
 */
export function bookKey(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The book of an imported file's records that name none: one per file. */
export function unnamedBookKey(sourceId: string): string {
  return `file:${sourceId}`;
}

/** The file an unnamed book stands for, or null for a named book. */
export function unnamedBookSource(key: string): string | null {
  return key.startsWith('file:') ? key.slice('file:'.length) : null;
}

/**
 * Tags a book's name carries in brackets, such as `Third Party`, `Homebrew` or `UA`. A year in
 * brackets is part of the title (a printing), not a tag.
 */
export function bookTags(name: string): string[] {
  const out: string[] = [];
  for (const match of name.matchAll(/\(([^)]+)\)/g)) {
    const tag = match[1]!.trim();
    if (tag && !/^\d{4}$/.test(tag) && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** A collection as the Library keeps it (ADR 0062). */
export interface BookCollection {
  id: string;
  name: string;
  bookKeys: readonly string[];
  campaignIds: readonly string[];
}

/**
 * The books a campaign uses (ADR 0062): every book in the collections that name it, or null
 * when none does and the campaign shows every book.
 */
export function campaignBooks(
  collections: readonly BookCollection[],
  campaignId: string | null,
): string[] | null {
  if (!campaignId) return null;
  const using = collections.filter((c) => c.campaignIds.includes(campaignId));
  if (using.length === 0) return null;
  return [...new Set(using.flatMap((c) => c.bookKeys))];
}

/** The books in some collections, by id; ids that name no collection add nothing. */
export function booksInCollections(
  collections: readonly BookCollection[],
  ids: readonly string[],
): string[] {
  const wanted = new Set(ids);
  return [...new Set(collections.filter((c) => wanted.has(c.id)).flatMap((c) => c.bookKeys))];
}

/**
 * Duplicates (ADR 0063): a record that is in more than one place. A group is a kind and a record
 * key; a copy is one place it is in, by file, book and edition. A GM's choice of copy is kept in
 * the Library as group → copy, so it survives Re-parse.
 */
export function duplicateGroupKey(kind: string, key: string): string {
  return `${kind}|${key}`;
}

/** One copy of a record: the file, the book (`bookKey`, '' for none) and the edition. */
export function copyKey(sourceId: string, book: string, edition: string): string {
  return `${sourceId}|${book}|${edition}`;
}

/** A record's copy key, from the record itself. */
export function copyKeyOf(record: {
  sourceId: string;
  sourceBook?: string;
  edition: string;
}): string {
  return copyKey(
    record.sourceId,
    record.sourceBook ? bookKey(record.sourceBook) : '',
    record.edition,
  );
}

/**
 * What must be shared before a record goes to a campaign's players in a message (ADR 0103), or
 * null when nothing must: a record from a book its book (Share the book and send), a homebrew
 * record itself (Share this record and send). Bundled SRD content every player has; a homebrew
 * creature or one of the campaign's own is never shared and goes in the message only. A creature
 * from a book goes with its stat block in that message only, but its book must still be shared.
 */
export type RecordShareNeed = { kind: 'book'; key: string; name: string } | { kind: 'record' };

export function recordShareNeed(
  record: Pick<CompendiumRecord, 'id' | 'kind' | 'sourceId' | 'sourceBook'>,
  shared: Pick<
    CampaignSettings['shared'],
    'sourceIds' | 'homebrewIds' | 'collectionIds' | 'bookKeys'
  >,
  collections: readonly BookCollection[],
  sourceName?: string,
): RecordShareNeed | null {
  const { sourceId } = record;
  if (isBundledSource(sourceId) || isCampaignSource(sourceId) || isSharedSource(sourceId)) {
    return null;
  }
  if (sourceId === HOMEBREW_SOURCE_ID) {
    if (record.kind === 'monster' || shared.homebrewIds.includes(record.id)) return null;
    return { kind: 'record' };
  }
  if (shared.sourceIds.includes(sourceId)) return null;
  const key = record.sourceBook ? bookKey(record.sourceBook) : unnamedBookKey(sourceId);
  if (shared.bookKeys.includes(key)) return null;
  if (booksInCollections(collections, shared.collectionIds).includes(key)) return null;
  return { kind: 'book', key, name: record.sourceBook?.trim() || sourceName || 'its book' };
}
