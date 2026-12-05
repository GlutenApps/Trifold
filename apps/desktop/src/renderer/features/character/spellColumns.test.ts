import { describe, expect, it } from 'vitest';
import { spellColumnSplit } from './spellColumns';

describe('spellColumnSplit', () => {
  it('keeps one level in one column', () => {
    expect(spellColumnSplit([])).toBe(0);
    expect(spellColumnSplit([12])).toBe(1);
  });

  it('stacks a short cantrip list over level 1', () => {
    // Cantrips 6, level 1 25, level 2 20: cantrips and level 1 share the first column.
    expect(spellColumnSplit([6, 25, 20])).toBe(2);
  });

  it('splits even levels down the middle', () => {
    expect(spellColumnSplit([4, 4, 4, 4])).toBe(2);
  });

  it('gives a long first level a column of its own', () => {
    expect(spellColumnSplit([30, 3, 3, 3])).toBe(1);
  });

  it('counts an empty level by its heading', () => {
    expect(spellColumnSplit([0, 0, 0])).toBe(1);
  });
});
