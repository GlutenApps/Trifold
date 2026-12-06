import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIBRARY_SCHEMA_VERSION } from '@trifold/schema';
import { testLogger } from '../test/support';
import { LIBRARY_TOO_NEW, LibrarySession, waitsForRole } from './session';

/** The first-run choice (ADR 0077): which Libraries wait for it. */

describe('waitsForRole', () => {
  const fresh = { role: null, sampleAdded: false, campaigns: 0 } as const;

  it('asks a new Library', () => {
    expect(waitsForRole(fresh)).toBe(true);
  });

  it('never asks a Library already used or answered', () => {
    expect(waitsForRole({ ...fresh, role: 'gm' })).toBe(false);
    expect(waitsForRole({ ...fresh, role: 'player' })).toBe(false);
    expect(waitsForRole({ ...fresh, sampleAdded: true })).toBe(false);
    expect(waitsForRole({ ...fresh, campaigns: 1 })).toBe(false);
  });
});

describe('a Library saved by a newer Trifold', () => {
  it('is not opened, says to update Trifold, and its settings file is left as it was', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'trifold-session-'));
    try {
      const file = join(dir, 'library.json');
      const newer = JSON.stringify({ schemaVersion: LIBRARY_SCHEMA_VERSION + 1, theme: 'light' });
      await writeFile(file, newer);
      const session = new LibrarySession(testLogger(), join(dir, 'no-resources'));
      const info = await session.open(dir);
      expect(info).toMatchObject({ ok: false, error: LIBRARY_TOO_NEW });
      expect(await readFile(file, 'utf8')).toBe(newer);
      session.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
