import { describe, expect, it } from 'vitest';
import { isBundledRecordId, isBundledSource, recordForEdition } from './sourceIds';

describe('bundled ids', () => {
  it('tells a bundled record id from the GM’s own and shared ones', () => {
    expect(isBundledRecordId('srd-2024:monster:goblin')).toBe(true);
    expect(isBundledRecordId('homebrew:monster:01J0000000000000000000000')).toBe(false);
    expect(isBundledRecordId('creature:monster:01J0000000000000000000000')).toBe(false);
    expect(isBundledRecordId('shared:C1:srd-2024:monster:goblin')).toBe(false);
  });

  it('spells bundled source ids and record ids alike', () => {
    expect(isBundledSource('srd-2014')).toBe(true);
    expect(isBundledSource('homebrew')).toBe(false);
  });
});

describe('recordForEdition', () => {
  const srd24 = { id: 'a', sourceId: 'srd-2024', edition: '2024' as const };
  const srd14 = { id: 'b', sourceId: 'srd-2014', edition: '2014' as const };
  const brew = { id: 'c', sourceId: 'homebrew', edition: '2024' as const };

  it('gives a legacy character the SRD 5.1 record where the SRD 5.2.1 one comes first', () => {
    expect(recordForEdition([srd24, srd14], '2014')).toBe(srd14);
    expect(recordForEdition([srd24, srd14], '2024')).toBe(srd24);
  });

  it('keeps the first record when it is the GM’s own, a book’s, or chosen', () => {
    expect(recordForEdition([brew, srd24, srd14], '2014')).toBe(brew);
  });

  it('keeps the first when no record of the edition is bundled, or no edition is given', () => {
    expect(recordForEdition([srd24], '2014')).toBe(srd24);
    expect(recordForEdition([srd24, srd14], undefined)).toBe(srd24);
    expect(recordForEdition([], '2014')).toBeUndefined();
  });
});
