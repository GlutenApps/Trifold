import { describe, expect, it } from 'vitest';
import type { PinnedRoll } from '@trifold/schema';
import { pinnedHere } from './pinnedRollsStore';

const pin = (id: string) => ({ id }) as PinnedRoll;

describe('pinnedHere', () => {
  it('counts a log entry as pinned only by a pin of the open campaign', () => {
    // Pinned in another campaign this session: free to pin in this one.
    expect(pinnedHere(['a1'], [pin('b7')])).toBe(false);
    expect(pinnedHere(['a1', 'b7'], [pin('b7')])).toBe(true);
    expect(pinnedHere(undefined, [pin('b7')])).toBe(false);
  });
});
