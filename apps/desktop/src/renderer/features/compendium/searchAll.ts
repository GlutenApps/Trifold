import type { CompendiumQuery, CompendiumRow } from '@trifold/api';

/** The most rows main returns for one search. */
export const SEARCH_PAGE = 2000;

/**
 * Every row a search matches. Main caps one search at 2,000 rows, and a Library with a large
 * compendium holds more creatures than that, so a list that must be whole (creature art, a
 * builder's options) reads page after page until the last.
 */
export async function searchAll(
  query: Omit<CompendiumQuery, 'limit' | 'offset'>,
): Promise<CompendiumRow[]> {
  const rows: CompendiumRow[] = [];
  for (;;) {
    const page = await window.trifold.compendium.search({
      ...query,
      limit: SEARCH_PAGE,
      offset: rows.length,
    });
    rows.push(...page.rows);
    if (page.rows.length < SEARCH_PAGE || rows.length >= page.total) return rows;
  }
}
