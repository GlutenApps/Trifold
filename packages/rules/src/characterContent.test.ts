import { describe, expect, it } from 'vitest';
import {
  booksMissing,
  characterContentOf,
  DEFAULT_CHARACTER_CONTENT,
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
