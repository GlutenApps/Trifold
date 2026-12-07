import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addFileLazily, newZip, writeZipTo } from './zipWrite';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trifold-zipwrite-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('writeZipTo', () => {
  it('rejects with a read that failed before it was called, leaving no partial file', async () => {
    const zip = newZip();
    addFileLazily(zip, join(dir, 'gone.json'), 'gone.json');
    zip.end();
    // The lazy read runs as soon as yazl pumps it: let it fail before writeZipTo listens.
    await new Promise((done) => setTimeout(done, 50));
    const partial = join(dir, 'out.zip.partial');
    await expect(writeZipTo(zip, partial)).rejects.toThrow(/ENOENT/);
    expect(await readdir(dir)).toEqual([]);
  });
});
