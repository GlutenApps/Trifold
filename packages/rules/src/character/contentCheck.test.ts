import { describe, expect, it } from 'vitest';
import { Sheet, type CharacterContent, type SheetRef } from '@trifold/schema';
import { DEFAULT_CHARACTER_CONTENT, asksAllowed, refOrigin } from '../characterContent';
import { autoApprove, type Finding } from './check';
import {
  contentFindings,
  sheetOptions,
  withContentFindings,
  type ContentKeys,
} from './contentCheck';

const ref = (kind: SheetRef['kind'], key: string, from?: SheetRef['from']): SheetRef => ({
  kind,
  key,
  name: key[0]!.toUpperCase() + key.slice(1),
  ...(from ? { from } : {}),
});

const keys = (over: Partial<Record<keyof ContentKeys, string[]>> = {}): ContentKeys => ({
  class: new Set(over.class ?? ['fighter']),
  subclass: new Set(over.subclass ?? ['champion']),
  species: new Set(over.species ?? ['human']),
  background: new Set(over.background ?? ['soldier']),
  feat: new Set(over.feat ?? ['alert']),
  spell: new Set(over.spell ?? []),
});

const sheet = Sheet.parse({
  classes: [
    {
      name: 'Lamplighter',
      level: 1,
      ref: ref('class', 'lamplighter', { origin: 'own', book: 'Book B' }),
    },
  ],
  speciesRef: ref('species', 'human', { origin: 'srd' }),
  backgroundRef: ref('background', 'wayfarer', { origin: 'shared', book: 'Book A' }),
  features: [
    { id: 'f1', name: 'Alert', ref: ref('feat', 'alert') },
    { id: 'f2', name: 'Kindle', ref: ref('class', 'lamplighter') },
  ],
  spells: [{ id: 's1', name: 'Glow', ref: ref('spell', 'glow', { origin: 'homebrew' }) }],
});

describe('options outside a campaign’s content (ADR 0086)', () => {
  it('lists the options a sheet names by record, once each', () => {
    const options = sheetOptions(sheet, { subclass: ref('class', 'champion') });
    expect(options.map((o) => `${o.kind}.${o.ref.key}`)).toEqual([
      'class.lamplighter',
      'subclass.champion',
      'species.human',
      'background.wayfarer',
      'feat.alert',
      'spell.glow',
    ]);
  });

  it('finds each option not in the set, where the sheet was made', () => {
    const found = contentFindings(sheetOptions(sheet), {
      keys: keys(),
      content: DEFAULT_CHARACTER_CONTENT,
    });
    expect(found.map((f) => [f.id, f.outside])).toEqual([
      ['content.class.lamplighter', true],
      ['content.background.wayfarer', true],
      ['content.spell.glow', true],
    ]);
    expect(found[1]!.rules).toBe(
      'A background that is not in this campaign’s Player Character Content.',
    );
  });

  it('on the GM’s side, leaves a player’s own options the setting allows unchecked', () => {
    const read = (content: CharacterContent) =>
      contentFindings(sheetOptions(sheet), { keys: keys(), content, sharedBy: 'Sam' }).map((f) => [
        f.id,
        f.outside,
        f.rules,
      ]);
    // The default allows players' own books, not their homebrew.
    expect(read(DEFAULT_CHARACTER_CONTENT)).toEqual([
      ['content.class.lamplighter', false, 'From Sam’s own copy of Book B: not checked.'],
      [
        'content.background.wayfarer',
        true,
        'A background that is not in this campaign’s Player Character Content.',
      ],
      [
        'content.spell.glow',
        true,
        'A spell that is not in this campaign’s Player Character Content.',
      ],
    ]);
    expect(read({ ...DEFAULT_CHARACTER_CONTENT, mode: 'sharedOwnHomebrew' })[2]).toEqual([
      'content.spell.glow',
      false,
      'From Sam’s own homebrew: not checked.',
    ]);
    expect(read({ ...DEFAULT_CHARACTER_CONTENT, mode: 'sharedOnly' })[0]![1]).toBe(true);
    // Only these books: a player's own copy of a listed book is theirs to bring.
    const listed: CharacterContent = {
      mode: 'onlyBooks',
      books: [{ kind: 'book', key: 'book b', name: 'Book B' }],
      letPlayersAsk: true,
    };
    expect(read(listed)[0]![1]).toBe(false);
    expect(read({ ...listed, books: [] })[0]![1]).toBe(true);
  });

  it('says a class outside the set once, and is never approved automatically', () => {
    const classNote: Finding = {
      id: 'unknown.lamplighter',
      kind: 'unknownClass',
      about: 'Lamplighter',
      rules: '',
      outside: false,
    };
    const content = contentFindings(sheetOptions(sheet), {
      keys: keys(),
      content: DEFAULT_CHARACTER_CONTENT,
    });
    const all = withContentFindings([classNote], content);
    expect(all.map((f) => f.id)).not.toContain('unknown.lamplighter');
    expect(autoApprove(all, undefined, '2026-12-03T00:00:00.000Z')).toBeNull();
  });
});

describe('where an option came from (ADR 0086)', () => {
  it('names the SRD, the GM’s shared content, homebrew and the player’s own books', () => {
    expect(refOrigin({ sourceId: 'srd-2024' })).toEqual({ origin: 'srd' });
    expect(refOrigin({ sourceId: 'homebrew' })).toEqual({ origin: 'homebrew' });
    expect(refOrigin({ sourceId: 'shared:c1', sharedFrom: { sourceName: 'Book A' } })).toEqual({
      origin: 'shared',
      book: 'Book A',
    });
    expect(refOrigin({ sourceId: 'xml-1', sourceBook: 'Book B' })).toEqual({
      origin: 'own',
      book: 'Book B',
    });
  });

  it('lets players ask only where Only these books says so', () => {
    expect(asksAllowed({ ...DEFAULT_CHARACTER_CONTENT, letPlayersAsk: true })).toBe(false);
    expect(asksAllowed({ mode: 'onlyBooks', books: [], letPlayersAsk: true })).toBe(true);
    expect(asksAllowed({ mode: 'onlyBooks', books: [], letPlayersAsk: false })).toBe(false);
  });
});
