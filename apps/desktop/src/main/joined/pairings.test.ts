import { describe, expect, it } from 'vitest';
import type { SheetPairing, SyncBase } from '@trifold/schema';
import { keepSynced, pair, pairHeld, pairingOf, unpairCharacter } from './pairings';

/** A stand-in for what was last in step: only its identity matters here. */
const base = (name: string) => ({ sheet: { name }, card: { name } }) as unknown as SyncBase;
const p = (pcId: string | null, characterId: string, synced: SyncBase | null = null) =>
  ({ pcId, characterId, synced }) satisfies SheetPairing;

describe('pairings (ADR 0091)', () => {
  it('pairs one character per PC and one PC per character', () => {
    let sheets: SheetPairing[] = [];
    sheets = pair(sheets, 'p1', 'K1');
    sheets = pair(sheets, 'p2', 'K2');
    expect(sheets).toEqual([p('p1', 'K1'), p('p2', 'K2')]);
    // K1 to p2: p2's old pairing and K1's pairing with p1 both go.
    expect(pair(sheets, 'p2', 'K1')).toEqual([p('p2', 'K1')]);
    // Taken away.
    expect(pair(sheets, 'p1', null)).toEqual([p('p2', 'K2')]);
    expect(unpairCharacter(sheets, 'K2')).toEqual([p('p1', 'K1')]);
  });

  it('keeps what was in step only while the same character stays with the same PC (ADR 0093)', () => {
    const sheets = [p('p1', 'K1', base('a'))];
    expect(pair(sheets, 'p1', 'K1')).toEqual([p('p1', 'K1', base('a'))]);
    expect(pair(sheets, 'p1', 'K2')).toEqual([p('p1', 'K2')]);
    expect(keepSynced(sheets, 'p1', 'K1', base('b'))).toEqual([p('p1', 'K1', base('b'))]);
    // For a character no longer there: nothing kept.
    expect(keepSynced(sheets, 'p1', 'K9', base('b'))).toEqual(sheets);
  });

  it('from an older table, gives the first character waiting to the first PC newly held that has none', () => {
    const sheets = [p('p1', 'K1'), p(null, 'K2')];
    const held = (...ids: string[]) => ids.map((id) => ({ id }));
    expect(pairHeld(sheets, held('p1', 'p2', 'p3'), ['p2', 'p3'], false)).toEqual([
      p('p1', 'K1'),
      p('p2', 'K2'),
    ]);
    // Every PC held has one: it waits.
    expect(pairHeld(sheets, held('p1'), ['p1'], false)).toBe(sheets);
    expect(pairHeld([p('p1', 'K1')], held('p2'), ['p2'], false)).toEqual([p('p1', 'K1')]);
    expect(pairingOf(sheets, null)?.characterId).toBe('K2');
  });

  it('lets several characters wait for their cards (ADR 0093)', () => {
    const sheets = [p('p1', 'K1'), p(null, 'K2')];
    expect(pair(sheets, null, 'K3')).toEqual([p('p1', 'K1'), p(null, 'K2'), p(null, 'K3')]);
    // Waiting again changes nothing for the others; moving K1 to wait frees p1.
    expect(pair(sheets, null, 'K1')).toEqual([p(null, 'K2'), p(null, 'K1')]);
  });

  it('pairs each card with the character it names, never by order (ADR 0093)', () => {
    const sheets = [p(null, 'K2'), p(null, 'K3'), p('gone', 'K4', base('a'))];
    const next = pairHeld(
      sheets,
      [
        { id: 'p3', character: 'K3' },
        { id: 'p2', character: 'K2' },
        // A card a character had before, after a release: the pairing moves, starting afresh.
        { id: 'p4', character: 'K4' },
        // A card that names no character (a pre-generated one) takes none.
        { id: 'p9' },
      ],
      ['p2', 'p3', 'p4', 'p9'],
      true,
    );
    expect(next).toEqual([p('p2', 'K2'), p('p3', 'K3'), p('p4', 'K4')]);
    // A PC with a sheet already keeps it, and a pairing with a PC still held stays there.
    const kept = [p('p1', 'K1'), p('p2', 'K2')];
    expect(
      pairHeld(
        kept,
        [
          { id: 'p1', character: 'K2' },
          { id: 'p2', character: 'K2' },
        ],
        [],
        true,
      ),
    ).toBe(kept);
  });
});
