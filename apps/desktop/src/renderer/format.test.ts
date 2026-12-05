import { describe, expect, it } from 'vitest';
import { campaignLabel, editionLabel, plural } from './format';

describe('format', () => {
  it('counts with the right word', () => {
    expect(plural(1, 'fight')).toBe('1 fight');
    expect(plural(0, 'fight')).toBe('0 fights');
    expect(plural(2, 'copy', 'copies')).toBe('2 copies');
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
});
