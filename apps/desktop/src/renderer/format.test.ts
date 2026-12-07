import { describe, expect, it } from 'vitest';
import {
  campaignLabel,
  editionLabel,
  formatDate,
  formatTime,
  isToday,
  joinNames,
  kindCount,
  plural,
} from './format';

describe('format', () => {
  it('counts with the right word', () => {
    expect(plural(1, 'fight')).toBe('1 fight');
    expect(plural(0, 'fight')).toBe('0 fights');
    expect(plural(2, 'copy', 'copies')).toBe('2 copies');
  });

  it('joins names with commas and a last "and"', () => {
    expect(joinNames([])).toBe('');
    expect(joinNames(['A'])).toBe('A');
    expect(joinNames(['A', 'B'])).toBe('A and B');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C');
  });

  it('counts records by kind', () => {
    expect(kindCount('monster', 14)).toBe('14 monsters');
    expect(kindCount('spell', 1)).toBe('1 spell');
    expect(kindCount('class', 1)).toBe('1 class');
    expect(kindCount('class', 2)).toBe('2 classes');
    expect(kindCount('species', 2)).toBe('2 species');
  });

  it('calls the 2014 rules legacy and leaves other editions as they are', () => {
    expect(editionLabel('2014')).toBe('legacy');
    expect(editionLabel('2024')).toBe('2024');
    expect(editionLabel('unknown')).toBe('unknown');
  });

  it('gives a campaign with no name a line', () => {
    expect(campaignLabel('')).toBe('Unnamed campaign');
    expect(campaignLabel('Greyford')).toBe('Greyford');
  });

  it('shows a time of day without its seconds', () => {
    const at = new Date(2026, 11, 5, 19, 40, 53);
    expect(formatTime(at)).toMatch(/40/);
    expect(formatTime(at)).not.toMatch(/53/);
    expect(formatTime(at.toISOString())).toBe(formatTime(at));
    expect(formatTime(at.getTime())).toBe(formatTime(at));
  });

  it('shows a date with its year and no time of day', () => {
    const label = formatDate(new Date(2026, 11, 5, 19, 40, 53).toISOString());
    expect(label).toMatch(/2026/);
    expect(label).not.toMatch(/40/);
  });

  it('knows today from another day', () => {
    expect(isToday(new Date())).toBe(true);
    expect(isToday(Date.now() - 48 * 3_600_000)).toBe(false);
  });
});
