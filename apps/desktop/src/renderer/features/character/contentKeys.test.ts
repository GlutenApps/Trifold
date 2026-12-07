import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompendiumQuery, CompendiumRow } from '@trifold/api';
import { contentKeys } from './contentKeys';

/** A content set's keys (ADR 0086): read page by page, 2,000 rows at a time, once per campaign. */

const PAGE = 2000;
const search = () => vi.mocked(window.trifold.compendium.search);

/** A compendium with `counts[kind]` records of each kind, served in pages like main does. */
function compendium(counts: Partial<Record<string, number>>, opts: { total?: number } = {}) {
  search().mockImplementation(async (q: CompendiumQuery) => {
    const all = counts[q.kind as string] ?? 0;
    const offset = q.offset ?? 0;
    const n = Math.max(0, Math.min(q.limit ?? PAGE, all - offset));
    const rows = Array.from(
      { length: n },
      (_, i) => ({ key: `${q.kind}-${offset + i}` }) as CompendiumRow,
    );
    return { rows, total: opts.total ?? all, tookMs: 0 };
  });
}

const callsFor = (kind: string) =>
  search()
    .mock.calls.map((c) => c[0])
    .filter((q) => q.kind === kind);

/** Each test reads its own campaign, so the module's cache from another test never answers. */
let n = 0;
const campaign = () => `campaign-${++n}`;

beforeEach(() => {
  search().mockReset();
});

describe('contentKeys', () => {
  it('reads every page of a kind until the last, with the campaign and the page size', async () => {
    compendium({ species: 9, background: 2, feat: 4500, spell: PAGE });
    const id = campaign();
    const keys = (await contentKeys(id))!;
    expect(keys.feat.size).toBe(4500);
    expect(keys.feat.has('feat-0')).toBe(true);
    expect(keys.feat.has('feat-4499')).toBe(true);
    expect(callsFor('feat').map((q) => q.offset)).toEqual([0, 2000, 4000]);
    expect(callsFor('feat').every((q) => q.limit === PAGE && q.contentFor === id)).toBe(true);
    expect(keys.species.size).toBe(9);
    expect(keys.background.size).toBe(2);
  });

  it('stops after a full page that reaches the total, without asking for an empty one', async () => {
    compendium({ spell: PAGE });
    const keys = (await contentKeys(campaign()))!;
    expect(keys.spell.size).toBe(PAGE);
    expect(callsFor('spell')).toHaveLength(1);
  });

  it('stops at a short page even when the total says there are more', async () => {
    compendium({ spell: 10 }, { total: 99_999 });
    const keys = (await contentKeys(campaign()))!;
    expect(keys.spell.size).toBe(10);
    expect(callsFor('spell')).toHaveLength(1);
  });

  it('stops when the total is reached even if a page came back full', async () => {
    // A total smaller than what was served: the loop trusts the total and does not ask again.
    compendium({ feat: 3 * PAGE }, { total: PAGE + 1 });
    await contentKeys(campaign());
    expect(callsFor('feat').map((q) => q.offset)).toEqual([0, PAGE]);
  });

  it('keeps one key for records that share it', async () => {
    search().mockImplementation(async (q: CompendiumQuery) => ({
      rows:
        q.kind === 'species'
          ? ([{ key: 'elf' }, { key: 'elf' }, { key: 'dwarf' }] as CompendiumRow[])
          : [],
      total: q.kind === 'species' ? 3 : 0,
      tookMs: 0,
    }));
    const keys = (await contentKeys(campaign()))!;
    expect([...keys.species].sort()).toEqual(['dwarf', 'elf']);
  });

  it('reads a campaign once, and again after a read that failed', async () => {
    compendium({ species: 1 });
    const id = campaign();
    await contentKeys(id);
    const calls = search().mock.calls.length;
    await contentKeys(id);
    expect(search().mock.calls.length).toBe(calls);

    const broken = campaign();
    search().mockRejectedValueOnce(new Error('index closed'));
    expect(await contentKeys(broken)).toBeNull();
    compendium({ species: 1 });
    const keys = await contentKeys(broken);
    expect(keys?.species.has('species-0')).toBe(true);
  });
});
