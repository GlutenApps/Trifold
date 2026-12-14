import { describe, expect, it } from 'vitest';
import { Pace } from './pace';

describe('Pace', () => {
  it('lets a device go so many times in a window, each device on its own', () => {
    let now = 0;
    const pace = new Pace(2, 1_000, () => now);
    expect(pace.allow('a')).toBe(true);
    expect(pace.allow('a')).toBe(true);
    expect(pace.allow('a')).toBe(false);
    expect(pace.allow('b')).toBe(true);
    now = 1_000;
    expect(pace.allow('a')).toBe(true);
  });
});
