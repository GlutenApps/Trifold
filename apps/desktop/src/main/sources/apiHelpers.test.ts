import { bookKey, sharedSourceId } from '@trifold/rules';
import { Campaign, CAMPAIGN_SCHEMA_VERSION, type CharacterContent } from '@trifold/schema';
import { describe, expect, it, vi } from 'vitest';
import { testLogger } from '../test/support';
import {
  contentSearchScope,
  createSourcesHelpers,
  WHOLE_LIBRARY,
  type SourcesContext,
} from './apiHelpers';

const GUIDE = bookKey('Field Guide');
const ALMANAC = bookKey('Marsh Almanac');
const BOOK_KINDS = ['xml', 'open5e'];

function campaign(over: {
  id?: string;
  preferredEdition?: '2024' | '2014';
  allowLegacy?: boolean;
  shared?: Partial<Campaign['settings']['shared']>;
  characterContent?: CharacterContent;
}): Campaign {
  return Campaign.parse({
    schemaVersion: CAMPAIGN_SCHEMA_VERSION,
    id: over.id ?? 'K1',
    name: 'Greyford',
    slug: 'greyford',
    preferredEdition: over.preferredEdition ?? '2024',
    allowLegacy: over.allowLegacy ?? true,
    settings: {
      shared: over.shared ?? {},
      ...(over.characterContent ? { characterContent: over.characterContent } : {}),
    },
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
}

describe('contentSearchScope', () => {
  it('reads the whole Library for a campaign this Library no longer has', () => {
    expect(contentSearchScope(null)).toBe(WHOLE_LIBRARY);
  });

  it('gives a GM the SRDs and every imported book when nothing is shared or collected', () => {
    const scope = contentSearchScope({ role: 'gm', campaign: campaign({}), collections: [] });
    expect(scope).toEqual({
      contentClauses: [{ sourceIds: ['srd-2024', 'srd-2014'] }, { sourceKinds: BOOK_KINDS }],
      campaignSourceId: null,
      campaignId: 'K1',
      // No collection names the campaign, so it uses every book.
      campaignBookKeys: null,
    });
  });

  it('gives a GM what the campaign shares: books, collections, sources and homebrew', () => {
    const collections = [
      { id: 'C1', name: 'Travel', bookKeys: [GUIDE, ALMANAC], campaignIds: [] },
      { id: 'C2', name: 'Not shared', bookKeys: [bookKey('Harbor Ledger')], campaignIds: [] },
    ];
    const scope = contentSearchScope({
      role: 'gm',
      campaign: campaign({
        allowLegacy: false,
        characterContent: { mode: 'sharedOnly', books: [], letPlayersAsk: false },
        // The guide is shared by itself and through its collection: it is named once.
        shared: {
          bookKeys: [GUIDE],
          collectionIds: ['C1'],
          sourceIds: ['F1'],
          homebrewIds: ['H1'],
        },
      }),
      collections,
    });
    expect(scope.contentClauses).toEqual([
      { sourceIds: ['srd-2024'] },
      { sourceKinds: BOOK_KINDS, bookKeys: [GUIDE, ALMANAC] },
      { sourceIds: ['F1'] },
      { recordIds: ['H1'] },
    ]);
  });

  it('limits a GM to the books of the collections the campaign uses', () => {
    const collections = [
      { id: 'C1', name: 'Travel', bookKeys: [GUIDE], campaignIds: ['K1'] },
      { id: 'C2', name: 'Marsh', bookKeys: [ALMANAC, GUIDE], campaignIds: ['K1', 'K2'] },
      { id: 'C3', name: 'Another campaign', bookKeys: ['other'], campaignIds: ['K2'] },
    ];
    const scope = contentSearchScope({ role: 'gm', campaign: campaign({}), collections });
    expect(scope.campaignId).toBe('K1');
    expect(scope.campaignBookKeys).toEqual([GUIDE, ALMANAC]);
  });

  it('reads the 2014 SRD alone for a GM whose campaign plays the 2014 rules', () => {
    const scope = contentSearchScope({
      role: 'gm',
      campaign: campaign({ preferredEdition: '2014' }),
      collections: [],
    });
    expect(scope.contentClauses?.[0]).toEqual({ sourceIds: ['srd-2014'] });
  });

  it('gives a player the shared source, and no campaign of their own Library', () => {
    const scope = contentSearchScope({
      role: 'player',
      joined: { campaignId: 'J1', preferredEdition: '2024', allowLegacy: false },
      homebrewIds: [],
    });
    expect(scope).toEqual({
      contentClauses: [
        { sourceIds: ['srd-2024'] },
        { sourceIds: [sharedSourceId('J1')] },
        { sourceKinds: BOOK_KINDS },
      ],
      campaignSourceId: sharedSourceId('J1'),
      campaignId: null,
      campaignBookKeys: null,
    });
  });

  it('reads a joined campaign that has not said its rules as 2024 with legacy options', () => {
    const scope = contentSearchScope({
      role: 'player',
      joined: { campaignId: 'J1' },
      homebrewIds: [],
    });
    expect(scope.contentClauses?.[0]).toEqual({ sourceIds: ['srd-2024', 'srd-2014'] });
  });

  it('gives a player an Only these books list from their own copy or the shared one', () => {
    const scope = contentSearchScope({
      role: 'player',
      joined: {
        campaignId: 'J1',
        characterContent: {
          mode: 'onlyBooks',
          letPlayersAsk: false,
          books: [
            { kind: 'book', key: GUIDE, name: 'Field Guide' },
            { kind: 'homebrew', key: 'homebrew', name: 'Shared homebrew' },
          ],
        },
      },
      homebrewIds: ['H1', 'H2'],
    });
    expect(scope.contentClauses).toEqual([
      { sourceKinds: BOOK_KINDS, bookKeys: [GUIDE] },
      { sourceIds: [sharedSourceId('J1')], bookKeys: [GUIDE] },
      { recordIds: ['H1', 'H2'] },
    ]);
  });
});

function helpersWith(over: Partial<Record<'allCampaigns' | 'contentContext', unknown>> = {}) {
  const calls: string[] = [];
  const ctx = {
    session: {
      store: { getSettings: () => ({ collections: [] }) },
      campaigns: { allCampaigns: over.allCampaigns ?? vi.fn(async () => []) },
      require: () => ({ store: {}, sources: {}, index: {} }),
    },
    joined: {
      ownSourcesChanged: vi.fn(async () => void calls.push('joined.ownSourcesChanged')),
      contentContext: over.contentContext ?? vi.fn(async () => null),
    },
    table: { sharedChanged: vi.fn(() => void calls.push('table.sharedChanged')) },
    windows: { sendToConsole: vi.fn() },
    logger: testLogger(),
  };
  return { helpers: createSourcesHelpers(ctx as unknown as SourcesContext), raw: ctx, calls };
}

describe('sourcesChanged', () => {
  it('tells a joined campaign and the table', () => {
    const { helpers, calls } = helpersWith();
    helpers.sourcesChanged();
    expect(calls).toEqual(['joined.ownSourcesChanged', 'table.sharedChanged']);
  });
});

describe('the import lock', () => {
  it('refuses a second import while one runs, and tells of the change when it ends', async () => {
    const { helpers, calls } = helpersWith();
    let finish!: () => void;
    helpers.beginImport();
    const running = helpers.holdImportLock(() => new Promise<void>((done) => (finish = done)));
    expect(() => helpers.beginImport()).toThrow('An import is already running');
    expect(calls).toEqual([]);
    finish();
    await running;
    expect(calls).toEqual(['joined.ownSourcesChanged', 'table.sharedChanged']);
    expect(() => helpers.beginImport()).not.toThrow();
  });

  it('lets the lock go and tells of the change when the import fails', async () => {
    const { helpers, calls } = helpersWith();
    await expect(
      helpers.holdImportLock(async () => {
        throw new Error('not a compendium');
      }),
    ).rejects.toThrow('not a compendium');
    expect(calls).toEqual(['joined.ownSourcesChanged', 'table.sharedChanged']);
    expect(() => helpers.beginImport()).not.toThrow();
  });

  it('stays quiet for a caller that tells of the change itself', async () => {
    const { helpers, calls } = helpersWith();
    await helpers.holdImportLock(async () => undefined, false);
    expect(calls).toEqual([]);
  });
});

describe('contentScopeFor', () => {
  it('reads a campaign once for searches asked together', async () => {
    const allCampaigns = vi.fn(async () => [{ slug: 'greyford', campaign: campaign({}) }]);
    const { helpers } = helpersWith({ allCampaigns });
    const [a, b] = await Promise.all([
      helpers.contentScopeFor('K1'),
      helpers.contentScopeFor('K1'),
    ]);
    expect(a).toBe(b);
    expect(a.campaignId).toBe('K1');
    expect(allCampaigns).toHaveBeenCalledTimes(1);
  });

  it('reads a joined campaign as a player, and the whole Library for none or an unknown one', async () => {
    const contentContext = vi.fn(async (id: string) =>
      id === 'J1' ? { joined: { campaignId: 'J1' }, homebrewIds: [] } : null,
    );
    const { helpers } = helpersWith({ contentContext });
    expect((await helpers.contentScopeFor('J1')).campaignSourceId).toBe(sharedSourceId('J1'));
    expect(await helpers.contentScopeFor('gone')).toBe(WHOLE_LIBRARY);
    expect(await helpers.contentScopeFor(null)).toBe(WHOLE_LIBRARY);
  });
});
