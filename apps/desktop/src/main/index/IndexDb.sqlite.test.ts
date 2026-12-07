import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCompendiumXml } from '@trifold/importers';
import type { CompendiumRecord, MonsterRecord, Source, SourceKind } from '@trifold/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleXml, testLogger } from '../test/support';
import { IndexDb, INDEX_VERSION } from './IndexDb';
import { syncIndex } from './sync';

/**
 * The derived index against a real SQLite file (DESIGN.md §4.3). better-sqlite3 is built for
 * Electron, so these run under Electron's own Node (`pnpm test:sqlite`, part of `pnpm test`) and
 * are left out of the plain Vitest run. SRD fixture content only.
 */

const fixture = sampleXml();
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

/** The fixture record with this name, as the source `sourceId` holds it. */
function named(sourceId: string, name: string): CompendiumRecord {
  const found = parse(sourceId).find((r) => r.name === name);
  if (!found) throw new Error(`${name} not in the fixture`);
  return found;
}

/** A record copied into another source, under its own id. */
const copyInto = <R extends CompendiumRecord>(
  r: R,
  sourceId: string,
  extra: Partial<R> = {},
): R => ({
  ...r,
  id: `${sourceId}-${r.id}`,
  sourceId,
  ...extra,
});

const SRD51 = 'system reference document 5 1';
const SRD521 = 'system reference document 5 2 1';

/** Each copy of a duplicated record, by its group, as the Duplicates tab reads them. */
function duplicates(preferEdition: '2024' | '2014' = '2024') {
  const groups = new Map<string, ReturnType<IndexDb['duplicateRows']>>();
  for (const row of index.duplicateRows(preferEdition)) {
    const group = `${row.kind}|${row.key}`;
    groups.set(group, [...(groups.get(group) ?? []), row]);
  }
  return groups;
}

describe('applyBookSettings (ADR 0061)', () => {
  const editions = (text: string) =>
    index
      .search({ kind: 'monster', text, collapse: false })
      .rows.filter((r) => r.displayName === 'Aboleth')
      .map((r) => r.edition)
      .sort();

  it('turns a book off: its records leave search and key lookups, and come back when on', () => {
    expect(editions('aboleth')).toEqual(['2014', '2024']);
    index.applyBookSettings({ [SRD51]: { starred: false, off: true } });
    expect(editions('aboleth')).toEqual(['2024']);
    expect(index.findByKey('monster', 'aboleth').map((r) => r.edition)).toEqual(['2024']);
    // Settings are the whole picture each time: a book left out is on again.
    index.applyBookSettings({});
    expect(editions('aboleth')).toEqual(['2014', '2024']);
  });

  it('stars a book’s records only, and a later call without it unstars them', () => {
    index.applyBookSettings({ [SRD51]: { starred: true, off: false } });
    const aboleth = duplicates().get('monster|aboleth')!;
    const starred = Object.fromEntries(aboleth.map((r) => [r.book_key, r.starred]));
    expect(starred).toEqual({ [SRD51]: 1, [SRD521]: 0 });
    // A starred book's copy answers first, before the preferred edition.
    expect(aboleth.find((r) => r.rn === 1)!.book_key).toBe(SRD51);
    index.applyBookSettings({});
    expect(
      duplicates()
        .get('monster|aboleth')!
        .every((r) => r.starred === 0),
    ).toBe(true);
  });

  it('never marks the bundled SRD’s records, though they cite the same book', () => {
    const srdAboleth = copyInto(named('srd-2014', 'Aboleth'), 'srd-2014');
    index.replaceSource(source('srd-2014', 'srd'), [srdAboleth]);
    index.applyBookSettings({ [SRD51]: { starred: false, off: true } });
    expect(index.get(srdAboleth.id)).not.toBeNull();
    const found = index.findByKey('monster', 'aboleth').map((r) => r.sourceId);
    expect(found).toContain('srd-2014');
    expect(found.filter((id) => id === BOOKS)).toHaveLength(1);
  });

  describe('a shared record steps aside for the player’s own copy (ADR 0060)', () => {
    const fireball = () => named(BOOKS, 'Fireball');
    const sharedFireball = (extra: Partial<CompendiumRecord> = {}) =>
      copyInto(fireball(), SHARED_HERE, extra);
    const share = (...records: CompendiumRecord[]) =>
      index.replaceSource(source(SHARED_HERE, 'shared'), [
        creature(SHARED_HERE, 'Lantern Wisp', 'celestial'),
        ...records,
      ]);
    const lookup = () =>
      index
        .findByKey('spell', fireball().key, false, null, null, SHARED_HERE)
        .filter((r) => r.edition === '2014')
        .map((r) => r.sourceId);

    it('the same record, edition and book in a file that is on', () => {
      share(sharedFireball());
      index.applyBookSettings({});
      expect(index.standInCount(SHARED_HERE)).toBe(1);
      expect(lookup()).toEqual([BOOKS]);
      // The shared creature with no copy of the player's own still answers.
      expect(index.standInCount(SHARED_ELSEWHERE)).toBe(0);
    });

    it('the same record named by the source it was shared from, when it names no book', () => {
      const { sourceBook: _b, sourcePage: _p, ...uncited } = sharedFireball();
      share({ ...uncited, sharedFrom: { sourceName: BOOKS, nonSrd: false } } as CompendiumRecord);
      index.applyBookSettings({});
      expect(index.standInCount(SHARED_HERE)).toBe(1);
    });

    it('not for another edition, another book or another source name', () => {
      share(
        sharedFireball({ id: 'other-edition', edition: '2024' }),
        sharedFireball({ id: 'other-book', sourceBook: 'Copper Ward Almanac' }),
      );
      index.applyBookSettings({});
      expect(index.standInCount(SHARED_HERE)).toBe(0);

      const { sourceBook: _b, ...uncited } = sharedFireball();
      share({
        ...uncited,
        sharedFrom: { sourceName: 'Lamplighter notes', nonSrd: false },
      } as CompendiumRecord);
      index.applyBookSettings({});
      expect(index.standInCount(SHARED_HERE)).toBe(0);
    });

    it('not when the player’s file is off, or the book in it is off', () => {
      share(sharedFireball());
      index.setSourceEnabled(BOOKS, false);
      index.applyBookSettings({});
      expect(index.standInCount(SHARED_HERE)).toBe(0);

      index.setSourceEnabled(BOOKS, true);
      index.applyBookSettings({ [SRD51]: { starred: false, off: true } });
      expect(index.standInCount(SHARED_HERE)).toBe(0);
      expect(lookup()).toEqual([SHARED_HERE]);
    });

    it('not for a copy in the bundled SRD, which is not the player’s own file', () => {
      share(sharedFireball());
      index.removeSource(BOOKS);
      index.replaceSource(source('srd-2014', 'srd'), [copyInto(fireball(), 'srd-2014')]);
      index.applyBookSettings({});
      expect(index.standInCount(SHARED_HERE)).toBe(0);
    });
  });
});

describe('applyChoices (ADR 0063)', () => {
  const leader = () =>
    duplicates()
      .get('monster|aboleth')!
      .find((r) => r.rn === 1)!;

  it('makes the chosen copy answer first, and marks it', () => {
    expect(leader().edition).toBe('2024');
    index.applyChoices({ 'monster|aboleth': `${BOOKS}|${SRD51}|2014` });
    expect(leader()).toMatchObject({ edition: '2014', book_key: SRD51, chosen: 1 });
    expect(
      duplicates()
        .get('monster|aboleth')!
        .filter((r) => r.chosen),
    ).toHaveLength(1);
    expect(index.findByKey('monster', 'aboleth')[0]!.edition).toBe('2014');
  });

  it('forgets a choice no longer in the settings', () => {
    index.applyChoices({ 'monster|aboleth': `${BOOKS}|${SRD51}|2014` });
    index.applyChoices({});
    expect(leader()).toMatchObject({ edition: '2024', chosen: 0 });
  });

  it('splits the group at its first bar only, and skips entries that do not read', () => {
    expect(() =>
      index.applyChoices({
        'no bar here': `${BOOKS}|${SRD51}|2014`,
        'monster|aboleth': `${BOOKS}|${SRD51}`,
        'spell|fireball': `${BOOKS}|${SRD51}|2014|extra`,
      }),
    ).not.toThrow();
    for (const rows of duplicates().values()) expect(rows.every((r) => r.chosen === 0)).toBe(true);
  });

  it('matches the copy by source, book and edition together', () => {
    // The right file and book with the wrong edition marks nothing.
    index.applyChoices({ 'monster|aboleth': `${BOOKS}|${SRD51}|2024` });
    expect(
      duplicates()
        .get('monster|aboleth')!
        .every((r) => r.chosen === 0),
    ).toBe(true);
  });
});

describe('duplicateRows (ADR 0063)', () => {
  it('lists a record in two books of one file, and not one in a single place', () => {
    const groups = duplicates();
    expect([...groups.get('monster|aboleth')!.map((r) => r.book_key)].sort()).toEqual([
      SRD51,
      SRD521,
    ]);
    expect(groups.get('spell|fireball')).toHaveLength(2);
    expect(groups.has('monster|young red dragon')).toBe(false);
    expect(groups.has('monster|wolf')).toBe(false);
    // Exactly one copy answers in each group.
    for (const rows of groups.values()) expect(rows.filter((r) => r.rn === 1)).toHaveLength(1);
  });

  it('puts the preferred edition first when nothing else decides', () => {
    expect(
      duplicates('2024')
        .get('monster|aboleth')!
        .find((r) => r.rn === 1)!.edition,
    ).toBe('2024');
    expect(
      duplicates('2014')
        .get('monster|aboleth')!
        .find((r) => r.rn === 1)!.edition,
    ).toBe('2014');
  });

  it('lists a record in two files, and ranks the GM’s homebrew first', () => {
    const dragon = named(BOOKS, 'Young Red Dragon');
    index.replaceSource(source('file-b', 'xml'), [copyInto(dragon, 'file-b')]);
    expect(
      duplicates()
        .get('monster|young red dragon')!
        .map((r) => r.source_id)
        .sort(),
    ).toEqual([BOOKS, 'file-b']);
    index.replaceSource(source('homebrew', 'homebrew'), [copyInto(dragon, 'homebrew')]);
    const rows = duplicates().get('monster|young red dragon')!;
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.rn === 1)!.source_id).toBe('homebrew');
  });

  it('leaves out the bundled SRD’s two editions on their own, but not with an imported copy', () => {
    const ogre = (sourceId: string, edition: '2014' | '2024') =>
      ({ ...creature(sourceId, 'Ogre', 'giant'), edition }) as MonsterRecord;
    index.replaceSource(source('srd-2014', 'srd'), [ogre('srd-2014', '2014')]);
    index.replaceSource(source('srd-2024', 'srd'), [ogre('srd-2024', '2024')]);
    expect(duplicates().has('monster|ogre')).toBe(false);
    index.replaceSource(source('file-b', 'xml'), [ogre('file-b', '2014')]);
    expect(duplicates().get('monster|ogre')).toHaveLength(3);
  });

  it('leaves out campaign creatures, sources that are off and books that are off', () => {
    const dragon = named(BOOKS, 'Young Red Dragon');
    index.replaceSource(source(HERE, 'campaign'), [copyInto(dragon, HERE)]);
    expect(duplicates().has('monster|young red dragon')).toBe(false);

    index.replaceSource(source('file-b', 'xml'), [copyInto(dragon, 'file-b')]);
    expect(duplicates().has('monster|young red dragon')).toBe(true);
    index.setSourceEnabled('file-b', false);
    expect(duplicates().has('monster|young red dragon')).toBe(false);

    index.applyBookSettings({ [SRD51]: { starred: false, off: true } });
    expect(duplicates().has('monster|aboleth')).toBe(false);
  });
});

describe('syncIndex', () => {
  /** A catalog listing these sources, and reading each one's records from what was indexed. */
  function catalog(sources: Source[]) {
    const records = new Map<string, CompendiumRecord[]>([
      [BOOKS, parse(BOOKS)],
      [HERE, [creature(HERE, 'Gate Warden', 'construct')]],
    ]);
    return {
      list: vi.fn(async () => sources),
      readAllRecords: vi.fn(async (id: string) => records.get(id) ?? []),
    };
  }
  function store(indexVersion = INDEX_VERSION) {
    const settings = { books: {}, duplicateChoices: {}, indexVersion };
    return {
      getSettings: () => settings,
      updateSettings: vi.fn(async (patch: Partial<typeof settings>) =>
        Object.assign(settings, patch),
      ),
    };
  }
  const sync = (c: ReturnType<typeof catalog>, s = store(), force = false) =>
    syncIndex(index, c as never, s as never, testLogger(), force);
  const reread = (c: ReturnType<typeof catalog>) => c.readAllRecords.mock.calls.map(([id]) => id);

  beforeEach(() => {
    index.removeSource(ELSEWHERE);
    index.removeSource(SHARED_HERE);
    index.removeSource(SHARED_ELSEWHERE);
  });

  it('reads nothing again when the hash, the switch and the name match', async () => {
    const c = catalog([source(BOOKS, 'xml'), source(HERE, 'campaign')]);
    const count = index.recordCount();
    await sync(c);
    expect(c.readAllRecords).not.toHaveBeenCalled();
    expect(index.recordCount()).toBe(count);
  });

  it('reads a source again when its file hash, its switch or its name changed', async () => {
    await sync(catalog([source(BOOKS, 'xml', { fileHash: 'abc' }), source(HERE, 'campaign')]));
    let c = catalog([source(BOOKS, 'xml', { fileHash: 'abc' }), source(HERE, 'campaign')]);
    await sync(c);
    expect(reread(c)).toEqual([]);

    c = catalog([source(BOOKS, 'xml', { fileHash: 'def' }), source(HERE, 'campaign')]);
    await sync(c);
    expect(reread(c)).toEqual([BOOKS]);

    c = catalog([
      source(BOOKS, 'xml', { fileHash: 'def', enabled: false }),
      source(HERE, 'campaign'),
    ]);
    await sync(c);
    expect(reread(c)).toEqual([BOOKS]);
    expect(index.search({ kind: 'monster', text: 'aboleth' }).rows).toEqual([]);

    c = catalog([
      source(BOOKS, 'xml', { fileHash: 'def', enabled: false }),
      source(HERE, 'campaign', { name: 'Copper Ward creatures' }),
    ]);
    await sync(c);
    expect(reread(c)).toEqual([HERE]);
  });

  it('updates which campaigns a source shows in without reading it again', async () => {
    const c = catalog([source(BOOKS, 'xml', { campaignIds: ['c2'] }), source(HERE, 'campaign')]);
    await sync(c);
    expect(c.readAllRecords).not.toHaveBeenCalled();
    expect(index.search({ kind: 'monster', campaignId: 'c1' }).total).toBe(0);
    expect(index.search({ kind: 'monster', campaignId: 'c2' }).total).toBeGreaterThan(0);
  });

  it('drops a source the catalog no longer lists, and indexes a new one', async () => {
    const c = catalog([source(BOOKS, 'xml'), source('homebrew', 'homebrew')]);
    await sync(c);
    expect(index.get(`${HERE}-Gate Warden`)).toBeNull();
    expect(
      index
        .listSourceRows()
        .map((r) => r.id)
        .sort(),
    ).toEqual([BOOKS, 'homebrew']);
    expect(reread(c)).toEqual(['homebrew']);
  });

  it('reads everything again when forced', async () => {
    const c = catalog([source(BOOKS, 'xml'), source(HERE, 'campaign')]);
    await sync(c, store(), true);
    expect(reread(c).sort()).toEqual([BOOKS, HERE].sort());
    expect(index.get(`${HERE}-Gate Warden`)?.displayName).toBe('Gate Warden');
  });

  it('marks the Library’s book settings and choices, and records the index version', async () => {
    const s = store(INDEX_VERSION - 1);
    Object.assign(s.getSettings(), {
      books: { [SRD51]: { starred: false, off: true } },
      duplicateChoices: {},
    });
    await sync(catalog([source(BOOKS, 'xml'), source(HERE, 'campaign')]), s);
    expect(index.findByKey('monster', 'aboleth').map((r) => r.edition)).toEqual(['2024']);
    expect(s.updateSettings).toHaveBeenCalledWith({ indexVersion: INDEX_VERSION });

    const current = store();
    await sync(catalog([source(BOOKS, 'xml'), source(HERE, 'campaign')]), current);
    expect(current.updateSettings).not.toHaveBeenCalled();
  });
});
