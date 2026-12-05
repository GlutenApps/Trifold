import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCompendiumXml } from '@trifold/importers';
import type { CompendiumRecord, MonsterRecord, Source, SourceKind } from '@trifold/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexDb, INDEX_VERSION } from './IndexDb';

/**
 * The derived index against a real SQLite file (DESIGN.md §4.3). better-sqlite3 is built for
 * Electron, so these run under Electron's own Node (`pnpm test:sqlite`, part of `pnpm test`) and
 * are left out of the plain Vitest run. SRD fixture content only.
 */

const fixture = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', 'fixtures', 'compendium-sample.xml'),
  'utf8',
);
const parse = (sourceId: string): CompendiumRecord[] =>
  parseCompendiumXml(fixture, { sourceId, defaultEdition: '2014' }).records;
const isMonster = (r: CompendiumRecord): r is MonsterRecord => r.kind === 'monster';
/** A monster the fixture lists once (some are there in both editions). */
function lone(records: CompendiumRecord[]): MonsterRecord {
  const monsters = records.filter(isMonster);
  return monsters.find((m) => monsters.filter((x) => x.key === m.key).length === 1)!;
}

function source(id: string, kind: SourceKind, extra: Partial<Source> = {}): Source {
  return {
    schemaVersion: 1,
    id,
    name: id,
    kind,
    enabled: true,
    defaultEdition: '2014',
    edition2024Books: [],
    license: { nonSrd: false, attribution: null },
    importedAt: '2026-12-05T00:00:00.000Z',
    importerVersion: 0,
    recordCounts: {},
    warnings: [],
    ...extra,
  };
}

/** One monster of the fixture under another source, with its own name, key and type. */
function creature(sourceId: string, name: string, type: string): MonsterRecord {
  const base = parse(sourceId).find(isMonster)!;
  return {
    ...base,
    id: `${sourceId}-${name}`,
    key: name.toLowerCase(),
    name,
    displayName: name,
    data: { ...base.data, type },
  };
}

const BOOKS = 'file-a';
const HERE = 'campaign:c1';
const ELSEWHERE = 'campaign:c2';
const SHARED_HERE = 'shared:j1';
const SHARED_ELSEWHERE = 'shared:j2';

let dir: string;
let index: IndexDb;
const names = (rows: { displayName: string }[]): string[] => rows.map((r) => r.displayName);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trifold-index-'));
  index = IndexDb.open(join(dir, 'index.sqlite'));
  index.replaceSource(source(BOOKS, 'xml'), parse(BOOKS));
  index.replaceSource(source(HERE, 'campaign'), [creature(HERE, 'Gate Warden', 'construct')]);
  index.replaceSource(source(ELSEWHERE, 'campaign'), [creature(ELSEWHERE, 'Marsh Lurker', 'ooze')]);
  index.replaceSource(source(SHARED_HERE, 'shared'), [
    creature(SHARED_HERE, 'Lantern Wisp', 'celestial'),
  ]);
  index.replaceSource(source(SHARED_ELSEWHERE, 'shared'), [
    creature(SHARED_ELSEWHERE, 'Lantern Wisp', 'fiend'),
  ]);
});

afterEach(async () => {
  index.close();
  await rm(dir, { recursive: true, force: true });
});

describe('IndexDb', () => {
  it('keeps what it was given, by id and by count, and forgets a removed source', () => {
    const all = parse(BOOKS);
    expect(index.recordCount()).toBe(all.length + 4);
    expect(index.stats().version).toBe(INDEX_VERSION);
    const warden = index.get(`${HERE}-Gate Warden`);
    expect(warden?.displayName).toBe('Gate Warden');
    index.removeSource(HERE);
    expect(index.get(`${HERE}-Gate Warden`)).toBeNull();
    expect(index.recordCount()).toBe(all.length + 3);
  });

  it('opens the same file again with its records', () => {
    const count = index.recordCount();
    index.close();
    index = IndexDb.open(join(dir, 'index.sqlite'));
    expect(index.recordCount()).toBe(count);
  });

  it('searches by name, and leaves out a source that is off unless asked', () => {
    const goblin = parse(BOOKS).find((r) => isMonster(r) && /goblin/i.test(r.name))!;
    const found = index.search({ kind: 'monster', text: 'goblin' });
    expect(names(found.rows)).toContain(goblin.displayName);
    expect(found.total).toBe(found.rows.length);
    index.setSourceEnabled(BOOKS, false);
    expect(index.search({ kind: 'monster', text: 'goblin' }).rows).toEqual([]);
    expect(
      names(index.search({ kind: 'monster', text: 'goblin', includeDisabled: true }).rows),
    ).toContain(goblin.displayName);
  });

  it('lists a campaign’s creatures and a joined campaign’s shared records only in their own', () => {
    const list = (campaignSourceId: string | null): string[] =>
      names(index.search({ kind: 'monster', campaignSourceId, collapse: false }).rows);
    const none = list(null);
    for (const name of ['Gate Warden', 'Marsh Lurker', 'Lantern Wisp']) {
      expect(none).not.toContain(name);
    }
    expect(list(HERE)).toContain('Gate Warden');
    expect(list(HERE)).not.toContain('Marsh Lurker');
    expect(list(SHARED_HERE).filter((n) => n === 'Lantern Wisp')).toHaveLength(1);
  });

  it('shows a source limited to some campaigns only in those, and with no campaign open', () => {
    index.setSourceCampaigns(BOOKS, ['c1']);
    const count = (campaignId: string | null): number =>
      index.search({ kind: 'monster', campaignId }).total;
    expect(count('c1')).toBeGreaterThan(0);
    expect(count(null)).toBe(count('c1'));
    expect(count('c2')).toBe(0);
    index.setSourceCampaigns(BOOKS, null);
    expect(count('c2')).toBe(count('c1'));
  });

  it('suggests and finds text within the same scope as the list', () => {
    expect(names(index.suggest('Gate'))).not.toContain('Gate Warden');
    expect(names(index.suggest('Gate', { campaignSourceId: HERE }))).toContain('Gate Warden');
    expect(names(index.suggest('Lantern', { campaignSourceId: SHARED_ELSEWHERE }))).toEqual([
      'Lantern Wisp',
    ]);
    // Text search runs its own ranking (bm25) beside the scope filter.
    const hits = index.searchText('darkvision', { limit: 5 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.sourceId === BOOKS)).toBe(true);
  });

  describe('findByKey', () => {
    it('finds a record of the books, and never a campaign’s own creature', () => {
      const only = lone(parse(BOOKS));
      expect(index.findByKey('monster', only.key).map((r) => r.sourceId)).toEqual([BOOKS]);
      expect(index.findByKey('monster', 'gate warden')).toEqual([]);
    });

    it('finds a shared record only for the joined campaign that is open', () => {
      expect(index.findByKey('monster', 'lantern wisp')).toEqual([]);
      const here = index.findByKey('monster', 'lantern wisp', false, null, null, SHARED_HERE);
      expect(here.map((r) => r.sourceId)).toEqual([SHARED_HERE]);
      const there = index.findByKey('monster', 'lantern wisp', false, null, null, SHARED_ELSEWHERE);
      expect(there.map((r) => r.sourceId)).toEqual([SHARED_ELSEWHERE]);
    });

    it('keeps to the open campaign for a source limited to some, and to sources that are on', () => {
      const only = lone(parse(BOOKS));
      index.setSourceCampaigns(BOOKS, ['c1']);
      expect(index.findByKey('monster', only.key, false, 'c1')).toHaveLength(1);
      expect(index.findByKey('monster', only.key, false, 'c2')).toEqual([]);
      index.setSourceEnabled(BOOKS, false);
      expect(index.findByKey('monster', only.key, false, 'c1')).toEqual([]);
      expect(index.findByKey('monster', only.key, true, 'c1')).toHaveLength(1);
    });
  });

  describe('facets', () => {
    it('offers only what the open campaign’s list can show', () => {
      const none = index.facets('monster').types;
      for (const type of ['construct', 'ooze', 'celestial', 'fiend']) {
        expect(none).not.toContain(type);
      }
      expect(none.length).toBeGreaterThan(0);
      const here = index.facets('monster', HERE, 'c1').types;
      expect(here).toContain('construct');
      expect(here).not.toContain('ooze');
      const joined = index.facets('monster', SHARED_HERE, null).types;
      expect(joined).toContain('celestial');
      expect(joined).not.toContain('fiend');
    });

    it('leaves out a source that is off or limited to another campaign', () => {
      index.setSourceCampaigns(BOOKS, ['c2']);
      expect(index.facets('monster', HERE, 'c1').types).toEqual(['construct']);
      index.setSourceCampaigns(BOOKS, null);
      index.setSourceEnabled(BOOKS, false);
      expect(index.facets('monster', HERE, 'c1').types).toEqual(['construct']);
    });
  });
});
