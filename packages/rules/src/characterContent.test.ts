import { describe, expect, it } from 'vitest';
import {
  booksMissing,
  campaignSrds,
  characterContentOf,
  contentScope,
  DEFAULT_CHARACTER_CONTENT,
  type ContentContext,
  SHARED_HOMEBREW,
  SRD_BOOKS,
} from './characterContent';

describe('Player Character Content (ADR 0086)', () => {
  it('reads a campaign with no setting as the default', () => {
    expect(characterContentOf({})).toEqual(DEFAULT_CHARACTER_CONTENT);
    expect(characterContentOf(undefined).mode).toBe('sharedAndOwn');
    const only = { mode: 'onlyBooks' as const, books: [], letPlayersAsk: false };
    expect(characterContentOf({ characterContent: only })).toBe(only);
  });

  it('names the books a setting relies on that a Library does not have', () => {
    const content = {
      mode: 'onlyBooks' as const,
      books: [
        SRD_BOOKS[0]!,
        SHARED_HOMEBREW,
        { kind: 'book' as const, key: 'book-a', name: 'Book A' },
        { kind: 'book' as const, key: 'book-b', name: 'Book B' },
      ],
      letPlayersAsk: false,
    };
    const shared = [
      { key: 'book-a', name: 'Book A' },
      { key: 'book-c', name: 'Book C' },
    ];
    const library = new Set(['book-a']);
    // The SRD and homebrew are never missing: only imported books are.
    expect(booksMissing(content, shared, library)).toEqual({
      listed: ['Book B'],
      shared: ['Book C'],
    });
    // A list kept while another setting is picked relies on nothing.
    expect(booksMissing({ ...content, mode: 'sharedOnly' }, [], library)).toEqual({
      listed: [],
      shared: [],
    });
  });
});

describe('the content set a setting gives (ADR 0086)', () => {
  const gm: ContentContext = {
    role: 'gm',
    edition: '2024',
    allowLegacy: false,
    shared: { sourceIds: ['src-1'], bookKeys: ['book-a'] },
    homebrewIds: ['h1'],
  };
  const player: ContentContext = {
    role: 'player',
    edition: '2024',
    allowLegacy: true,
    sharedSourceId: 'shared-c1',
    homebrewIds: ['shared-c1:h1'],
  };
  const setting = (mode: (typeof DEFAULT_CHARACTER_CONTENT)['mode'], books = []) => ({
    mode,
    books,
    letPlayersAsk: false,
  });

  it('reads "the SRD" as the campaign’s rules, with SRD 5.1 for legacy options', () => {
    expect(campaignSrds({ edition: '2024', allowLegacy: false })).toEqual(['srd-2024']);
    expect(campaignSrds({ edition: '2024', allowLegacy: true })).toEqual(['srd-2024', 'srd-2014']);
    expect(campaignSrds({ edition: '2014', allowLegacy: true })).toEqual(['srd-2014']);
  });

  it('gives a GM’s campaign its shared content, and the GM’s own books by default', () => {
    expect(contentScope(setting('sharedOnly'), gm)).toEqual([
      { sourceIds: ['srd-2024'] },
      { sourceKinds: ['xml', 'open5e'], bookKeys: ['book-a'] },
      { sourceIds: ['src-1'] },
      { recordIds: ['h1'] },
    ]);
    expect(contentScope(setting('sharedAndOwn'), gm)).toContainEqual({
      sourceKinds: ['xml', 'open5e'],
    });
    expect(contentScope(setting('sharedOwnHomebrew'), gm)).toContainEqual({
      sourceKinds: ['homebrew'],
    });
  });

  it('gives a player the shared source, and their own books and homebrew as the setting allows', () => {
    expect(contentScope(setting('sharedOnly'), player)).toEqual([
      { sourceIds: ['srd-2024', 'srd-2014'] },
      { sourceIds: ['shared-c1'] },
    ]);
    expect(contentScope(setting('sharedAndOwn'), player)).toEqual([
      { sourceIds: ['srd-2024', 'srd-2014'] },
      { sourceIds: ['shared-c1'] },
      { sourceKinds: ['xml', 'open5e'] },
    ]);
    expect(contentScope(setting('sharedOwnHomebrew'), player)).toContainEqual({
      sourceKinds: ['homebrew'],
    });
  });

  it('gives Only these books just what is listed: the SRD only when it is', () => {
    const books = [{ kind: 'book' as const, key: 'book-b', name: 'Book B' }, SHARED_HOMEBREW];
    const only = { mode: 'onlyBooks' as const, books, letPlayersAsk: false };
    expect(contentScope(only, player)).toEqual([
      { sourceKinds: ['xml', 'open5e'], bookKeys: ['book-b'] },
      { sourceIds: ['shared-c1'], bookKeys: ['book-b'] },
      { recordIds: ['shared-c1:h1'] },
    ]);
    expect(contentScope({ ...only, books: [SRD_BOOKS[1]!] }, gm)).toEqual([
      { sourceIds: ['srd-2014'] },
    ]);
    expect(contentScope({ ...only, books: [] }, gm)).toEqual([]);
  });
});
