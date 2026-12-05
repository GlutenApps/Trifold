import { describe, expect, it, vi } from 'vitest';
import type { CompendiumRow } from '@trifold/api';
import { SEARCH_PAGE, searchAll } from './searchAll';

const row = (n: number) => ({ id: `r${n}`, key: `k${n}` }) as unknown as CompendiumRow;

describe('searchAll', () => {
  it('reads past the 2,000 rows one search returns', async () => {
    const all = Array.from({ length: SEARCH_PAGE + 3 }, (_, i) => row(i));
    const search = vi.mocked(window.trifold.compendium.search);
    search.mockReset();
    search.mockImplementation(async (q) => ({
      rows: all.slice(q.offset ?? 0, (q.offset ?? 0) + (q.limit ?? 50)),
      total: all.length,
      tookMs: 0,
    }));
    const rows = await searchAll({ kind: 'monster', collapse: true });
    expect(rows).toHaveLength(SEARCH_PAGE + 3);
    expect(rows.at(-1)!.id).toBe(`r${SEARCH_PAGE + 2}`);
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[1]![0]).toMatchObject({ offset: SEARCH_PAGE, limit: SEARCH_PAGE });
  });

  it('asks once when everything fits', async () => {
    const search = vi.mocked(window.trifold.compendium.search);
    search.mockReset();
    search.mockResolvedValue({ rows: [row(1)], total: 1, tookMs: 0 });
    expect(await searchAll({ kind: 'spell' })).toHaveLength(1);
    expect(search).toHaveBeenCalledTimes(1);
  });
});
