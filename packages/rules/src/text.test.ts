import { describe, expect, it } from 'vitest';
import { capitalize, ordinal } from './text';

describe('capitalize', () => {
  it('puts the first character in capitals and leaves the rest', () => {
    expect(capitalize('fiend')).toBe('Fiend');
    expect(capitalize('leather armor')).toBe('Leather armor');
    expect(capitalize('dEX')).toBe('DEX');
    expect(capitalize('')).toBe('');
  });
});

describe('ordinal', () => {
  it('names spell levels', () => {
    expect([0, 1, 2, 3, 4, 9].map(ordinal)).toEqual(['0th', '1st', '2nd', '3rd', '4th', '9th']);
  });
});
