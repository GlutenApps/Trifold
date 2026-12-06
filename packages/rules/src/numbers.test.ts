import { describe, expect, it } from 'vitest';
import { clamp, clampLevel, signed, signedProse } from './numbers';

describe('number helpers', () => {
  it('holds a number in a range, and a level to 1–20', () => {
    expect(clamp(5, 1, 3)).toBe(3);
    expect(clamp(-2, 0, 9)).toBe(0);
    expect(clamp(4, 0, 9)).toBe(4);
    expect(clampLevel(0)).toBe(1);
    expect(clampLevel(23)).toBe(20);
    expect(clampLevel(7)).toBe(7);
  });

  it('writes a sign: a hyphen for dice text, a true minus for a sentence', () => {
    expect(signed(3)).toBe('+3');
    expect(signed(0)).toBe('+0');
    expect(signed(-1)).toBe('-1');
    expect(signedProse(2)).toBe('+2');
    expect(signedProse(-1)).toBe('−1');
  });
});
