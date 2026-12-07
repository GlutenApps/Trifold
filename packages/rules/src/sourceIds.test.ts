import { describe, expect, it } from 'vitest';
import { isBundledRecordId, isBundledSource } from './sourceIds';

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
