import { bookKey } from '@trifold/rules';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testLogger } from '../test/support';
import { createSourcesHelpers, type SourcesContext } from './apiHelpers';
import { createBooksApi } from './booksApi';
import { importXmlSource, reimportSource } from './importXml';
import type * as ImportXml from './importXml';
import { createSourcesApi } from './sourcesApi';

vi.mock('electron', () => ({ dialog: {} }));
// The importer itself has its own tests; here it only has to have run.
vi.mock('./importXml', async (original) => ({
  ...(await original<typeof ImportXml>()),
  importXmlSource: vi.fn(async () => ({ sourceId: 'F1' })),
  reimportSource: vi.fn(async () => ({ sourceId: 'F1' })),
}));

/**
 * The after-change hooks (finding main-runtime, "applied unevenly"): every action of the
 * `sources` and `books` namespaces that changes a source or a book tells both a joined campaign
 * and the table, through `sourcesChanged`. The Library here is fakes: no files and no index.
 */
const GUIDE = bookKey('Field Guide');
const FILE = { id: 'F1', name: 'Field Guide', kind: 'xml', enabled: true, campaignIds: null };

function library() {
  const calls: string[] = [];
  let settings = {
    disabledSourceIds: [] as string[],
    books: {} as Record<string, { starred: boolean; off: boolean }>,
    collections: [{ id: 'C1', name: 'Travel', bookKeys: [GUIDE], campaignIds: [] }],
    duplicateChoices: {} as Record<string, string>,
  };
  const store = {
    getSettings: () => settings,
    updateSettings: vi.fn(async (patch: (s: typeof settings) => Partial<typeof settings>) => {
      settings = { ...settings, ...patch(settings) };
      return settings;
    }),
  };
  const sources = {
    get: vi.fn(async (id: string) => (id === FILE.id ? FILE : null)),
    write: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    // No original is kept there, so nothing is offered for Re-parse.
    dirFor: (id: string) => `Z:/no-such-library/sources/${id}`,
  };
  const bundled = {
    has: (id: string) => id === 'srd-2024',
    sources: (disabled: string[]) => [{ id: 'srd-2024', enabled: !disabled.includes('srd-2024') }],
  };
  const index = {
    setSourceEnabled: vi.fn(),
    setSourceCampaigns: vi.fn(),
    removeSource: vi.fn(),
    applyBookSettings: vi.fn(),
    applyChoices: vi.fn(),
    bookRows: () => [],
  };
  const shared = { sourceIds: [], homebrewIds: [], collectionIds: [], bookKeys: [] as string[] };
  const campaign = { id: 'K1', settings: { shared } };
  const campaigns = {
    allCampaigns: vi.fn(async () => [{ slug: 'greyford', campaign }]),
    updateCampaignOf: vi.fn(async (_slug: string, change: (c: typeof campaign) => unknown) =>
      change(campaign),
    ),
  };
  const ctx = {
    session: {
      store,
      sources,
      campaigns,
      require: () => ({ store, sources, bundled, index, catalog: {} }),
      requireCampaigns: () => campaigns,
    },
    joined: {
      ownSourcesChanged: vi.fn(async () => void calls.push('joined')),
      openSharedSourceId: () => null,
    },
    table: { sharedChanged: vi.fn(() => void calls.push('table')) },
    windows: { sendToConsole: vi.fn() },
    logger: testLogger(),
  } as unknown as SourcesContext;
  const helpers = createSourcesHelpers(ctx);
  return {
    calls,
    index,
    store,
    ...createSourcesApi(ctx, helpers),
    ...createBooksApi(ctx, helpers),
  };
}

const BOTH = ['joined', 'table'];

beforeEach(() => {
  vi.mocked(importXmlSource).mockClear();
  vi.mocked(reimportSource).mockClear();
});

describe('a change in the sources namespace tells a joined campaign and the table', () => {
  it('after a file is imported', async () => {
    const lib = library();
    await lib.sources.importFile('C:/files/Field Guide.xml');
    expect(importXmlSource).toHaveBeenCalledTimes(1);
    expect(lib.calls).toEqual(BOTH);
  });

  it('after an import that failed, since part of it may have been written', async () => {
    const lib = library();
    vi.mocked(importXmlSource).mockRejectedValueOnce(new Error('not a compendium'));
    await expect(lib.sources.importFile('C:/files/notes.xml')).rejects.toThrow('not a compendium');
    expect(lib.calls).toEqual(BOTH);
  });

  it('after a re-parse, and after its 2024 books are set', async () => {
    const lib = library();
    await lib.sources.reimport('F1');
    expect(lib.calls).toEqual(BOTH);
    await lib.sources.setEdition2024Books('F1', ['Field Guide']);
    expect(reimportSource).toHaveBeenCalledTimes(2);
    expect(lib.calls).toEqual([...BOTH, ...BOTH]);
  });

  it('after an imported file is switched off', async () => {
    const lib = library();
    expect(await lib.sources.setEnabled('F1', false)).toMatchObject({ id: 'F1', enabled: false });
    expect(lib.calls).toEqual(BOTH);
  });

  it('after a bundled source is switched off', async () => {
    const lib = library();
    expect(await lib.sources.setEnabled('srd-2024', false)).toMatchObject({ enabled: false });
    expect(lib.store.getSettings().disabledSourceIds).toEqual(['srd-2024']);
    expect(lib.calls).toEqual(BOTH);
  });

  it('after a file is limited to some campaigns', async () => {
    const lib = library();
    const next = await lib.sources.setCampaigns('F1', ['K1', 'K1']);
    expect(next.campaignIds).toEqual(['K1']);
    expect(lib.calls).toEqual(BOTH);
  });

  it('after a file is removed', async () => {
    const lib = library();
    await lib.sources.remove('F1');
    expect(lib.index.removeSource).toHaveBeenCalledWith('F1');
    expect(lib.calls).toEqual(BOTH);
  });

  it('but not after a change that was refused', async () => {
    const lib = library();
    await expect(lib.sources.remove('srd-2024')).rejects.toThrow('not removed');
    await expect(lib.sources.setCampaigns('srd-2024', ['K1'])).rejects.toThrow('imported file');
    await expect(lib.sources.setCampaigns('F1', [])).rejects.toThrow('at least one campaign');
    await expect(lib.sources.setEnabled('nothing', true)).rejects.toThrow('not found');
    expect(lib.calls).toEqual([]);
  });
});

describe('a change in the books namespace tells a joined campaign and the table', () => {
  it('after a book is starred or switched off', async () => {
    const lib = library();
    await lib.books.update([GUIDE], { off: true });
    expect(lib.index.applyBookSettings).toHaveBeenCalledWith({
      [GUIDE]: { starred: false, off: true },
    });
    expect(lib.calls).toEqual(BOTH);
  });

  it('after the rules of books are set', async () => {
    const lib = library();
    await lib.books.setRules([GUIDE], true);
    expect(lib.calls).toEqual(BOTH);
  });

  it('once after books are deleted, when their settings are written', async () => {
    const lib = library();
    lib.store.updateSettings.mockImplementationOnce(async () => {
      expect(lib.calls).toEqual([]);
      return lib.store.getSettings();
    });
    await lib.books.delete([GUIDE]);
    expect(lib.calls).toEqual(BOTH);
  });

  it('after a book or a collection is shared with a campaign', async () => {
    const lib = library();
    await lib.books.share([GUIDE], 'K1', true);
    expect(lib.calls).toEqual(BOTH);
    await lib.books.shareCollection('C1', ['K1']);
    expect(lib.calls).toEqual([...BOTH, ...BOTH]);
  });
});
