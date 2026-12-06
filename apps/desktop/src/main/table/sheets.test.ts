import { describe, expect, it } from 'vitest';
import { CHARACTER_SCHEMA_VERSION } from '@trifold/schema';
import { readSharedSheet, SHEET_TOO_NEW, SHEET_UNREADABLE } from './sheets';

/** A sheet shared from another Trifold (ADR 0078), at whatever schema version it writes. */
const sheet = (schemaVersion: number) => ({
  schemaVersion,
  id: 'K1',
  name: 'Lamplighter',
  kind: 'external',
  edition: '2024',
  numbers: { classText: 'Rogue 3', level: 3 },
  createdAt: '2026-11-24T00:00:00.000Z',
  updatedAt: '2026-11-24T00:00:00.000Z',
});

describe('a shared sheet as it arrives', () => {
  it('from an older Trifold is brought forward to this version', () => {
    const read = readSharedSheet(sheet(1));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.character.schemaVersion).toBe(CHARACTER_SCHEMA_VERSION);
      expect(read.character.name).toBe('Lamplighter');
    }
  });

  it('leaves out what a GM never reads: notes, the build and the portrait', () => {
    const read = readSharedSheet({ ...sheet(1), notes: 'Private', portrait: 'p.png' });
    expect(read.ok && 'notes' in read.character).toBe(false);
    expect(read.ok && 'portrait' in read.character).toBe(false);
  });

  it('from a newer Trifold is refused, telling the player their GM should update', () => {
    expect(readSharedSheet(sheet(CHARACTER_SCHEMA_VERSION + 1))).toEqual({
      ok: false,
      message: SHEET_TOO_NEW,
    });
    expect(SHEET_TOO_NEW).toContain('GM');
  });

  it('that is not a sheet is refused as unreadable', () => {
    expect(readSharedSheet({ schemaVersion: 1, name: 'Lamplighter' })).toEqual({
      ok: false,
      message: SHEET_UNREADABLE,
    });
  });
});
