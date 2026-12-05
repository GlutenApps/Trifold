import { describe, expect, it } from 'vitest';
import { maskedLabelFor, newToken } from './tokenBuild';

describe('maskedLabelFor', () => {
  it('is the type with a capital, or Creature without one', () => {
    expect(maskedLabelFor('beast')).toBe('Beast');
    expect(maskedLabelFor('')).toBe('Creature');
    expect(maskedLabelFor(undefined)).toBe('Creature');
    expect(maskedLabelFor(null)).toBe('Creature');
  });
});

describe('newToken', () => {
  it('fills in a plain token around what it is given', () => {
    const token = newToken({
      kind: 'marker',
      ref: { kind: 'custom', name: 'Marker' },
      label: 'Marker',
      at: { x: 3, y: 4 },
      role: 'neutral',
      glyph: null,
    });
    expect(token.id).toBeTruthy();
    expect(token).toEqual({
      id: token.id,
      kind: 'marker',
      ref: { kind: 'custom', name: 'Marker' },
      label: 'Marker',
      x: 3,
      y: 4,
      footprint: 1,
      role: 'neutral',
      hidden: false,
      nameMasked: false,
      dead: false,
    });
    expect('maskedLabel' in token).toBe(false);
    expect('glyph' in token).toBe(false);
  });

  it('keeps what a creature token sets, in the order tokens are written', () => {
    const token = newToken({
      kind: 'creature',
      ref: { kind: 'custom', name: 'Wolf' },
      label: 'Wolf 2',
      maskedLabel: 'Beast',
      at: { x: 0, y: 0 },
      footprint: 2,
      role: 'enemy',
      hidden: true,
      nameMasked: true,
      dead: true,
      glyph: 'wolf-head',
    });
    expect(Object.keys(token)).toEqual([
      'id',
      'kind',
      'ref',
      'label',
      'maskedLabel',
      'x',
      'y',
      'footprint',
      'role',
      'hidden',
      'nameMasked',
      'dead',
      'glyph',
    ]);
    expect(token).toMatchObject({ footprint: 2, hidden: true, nameMasked: true, dead: true });
  });

  it('makes a new id each time', () => {
    const make = () =>
      newToken({
        kind: 'pc',
        ref: { kind: 'pc', pcId: 'p', name: 'Mira' },
        label: 'Mira',
        at: { x: 1, y: 1 },
        role: 'ally',
      });
    expect(make().id).not.toBe(make().id);
  });
});
