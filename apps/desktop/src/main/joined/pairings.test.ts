import { describe, expect, it } from 'vitest';
import type { SheetPairing, SyncBase } from '@trifold/schema';
import { fillPending, keepSynced, pair, pairingOf, unpairCharacter } from './pairings';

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

  it('gives the pairing with no PC to the first PC held that has none', () => {
    const sheets = [p('p1', 'K1'), p(null, 'K2')];
    expect(fillPending(sheets, ['p1', 'p2', 'p3'])).toEqual([p('p1', 'K1'), p('p2', 'K2')]);
    // Every PC held has one: it waits.
    expect(fillPending(sheets, ['p1'])).toBe(sheets);
    expect(fillPending([p('p1', 'K1')], ['p2'])).toEqual([p('p1', 'K1')]);
    expect(pairingOf(sheets, null)?.characterId).toBe('K2');
    // Only one pairing waits for a PC.
    expect(pair(sheets, null, 'K3')).toEqual([p('p1', 'K1'), p(null, 'K3')]);
  });
});
