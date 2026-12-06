import { describe, expect, it } from 'vitest';
import { formatDate, formatTime } from '../../format';
import { lastSeenText } from './PlayerTable';

describe('lastSeenText', () => {
  it('gives a time for today and the app’s date for another day', () => {
    const now = new Date();
    expect(lastSeenText(now.toISOString())).toBe(`at ${formatTime(now)}`);
    const before = new Date(2026, 10, 24, 19, 40).toISOString();
    expect(lastSeenText(before)).toBe(`on ${formatDate(before)}`);
    // The year is part of it, as in every other date the app shows.
    expect(lastSeenText(before)).toContain('2026');
  });
});
