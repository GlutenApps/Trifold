import type { CampaignSettings, CharacterContent, CharacterContentBook } from '@trifold/schema';

/**
 * Player Character Content (ADR 0086): what a campaign's characters are built from. Pure helpers
 * for the setting; the content set it gives is worked out where the builder reads it.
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
