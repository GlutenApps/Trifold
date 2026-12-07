import { describe, expect, it } from 'vitest';
import { fieldKey } from './fieldKey';

describe('fieldKey', () => {
  it('matches a field name whatever its case and spacing', () => {
    expect(fieldKey('  CLASS  LEVEL ')).toBe('class level');
    expect(fieldKey('Check Box37')).toBe('check box37');
    expect(fieldKey('ST\tStrength')).toBe('st strength');
  });
});
