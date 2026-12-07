import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CAMPAIGN_SCHEMA_VERSION, LIBRARY_SCHEMA_VERSION } from '@trifold/schema';
import {
  addFileLazily,
  eachEntry,
  newerThanThisApp,
  newZip,
  readStream,
  walkFiles,
  writeZipTo,
} from './zipWrite';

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

/** A zip at `name` in the test folder holding `files`, by entry name. */
async function zipOf(name: string, files: Record<string, string>): Promise<string> {
  const zip = newZip();
  for (const [entry, text] of Object.entries(files)) zip.addBuffer(Buffer.from(text), entry);
  zip.end();
  const path = join(dir, name);
  await writeZipTo(zip, path);
  return path;
}

describe('eachEntry', () => {
  it('visits every entry in order, one at a time, and opens the ones asked for', async () => {
    const path = await zipOf('a.zip', { 'one.txt': '1', 'sub/two.txt': '22', 'three.txt': '333' });
    const seen: string[] = [];
    let busy = false;
    await eachEntry(path, async (entry, open) => {
      expect(busy).toBe(false);
      busy = true;
      const text =
        entry.fileName === 'three.txt' ? '' : (await readStream(await open())).toString();
      seen.push(`${entry.fileName}=${text}`);
      busy = false;
    });
    expect(seen).toEqual(['one.txt=1', 'sub/two.txt=22', 'three.txt=']);
  });

  it('stops at a visit that throws, rejecting with its error', async () => {
    const path = await zipOf('b.zip', { 'one.txt': '1', 'two.txt': '2', 'three.txt': '3' });
    const seen: string[] = [];
    await expect(
      eachEntry(path, (entry) => {
        seen.push(entry.fileName);
        if (entry.fileName === 'two.txt') throw new Error('stop here');
      }),
    ).rejects.toThrow('stop here');
    expect(seen).toEqual(['one.txt', 'two.txt']);
  });

  it('rejects for a file that is not a zip', async () => {
    const path = join(dir, 'not.zip');
    await writeFile(path, 'plain text');
    await expect(eachEntry(path, () => undefined)).rejects.toThrow();
  });
});

describe('walkFiles', () => {
  it('lists files with forward slashes, leaving out temp files and what skip refuses', async () => {
    await mkdir(join(dir, 'a', 'b'), { recursive: true });
    await mkdir(join(dir, 'logs'));
    await writeFile(join(dir, 'top.json'), '');
    await writeFile(join(dir, 'a', 'b', 'deep.json'), '');
    await writeFile(join(dir, 'a', 'half.json.tmp'), '');
    await writeFile(join(dir, 'a', 'b', 'zip.partial'), '');
    await writeFile(join(dir, 'logs', 'today.log'), '');
    const files = await walkFiles(dir, { skip: (rel) => rel === 'logs' });
    expect(files.sort()).toEqual(['a/b/deep.json', 'top.json']);
  });

  it('throws for a folder it cannot read, or with quiet lists nothing', async () => {
    const missing = join(dir, 'missing');
    await expect(walkFiles(missing)).rejects.toThrow();
    expect(await walkFiles(missing, { quiet: true })).toEqual([]);
  });
});

describe('newerThanThisApp', () => {
  it('is true when either schema version is past this Trifold’s', () => {
    const versions = (library: number, campaign: number) => ({
      librarySchemaVersion: library,
      campaignSchemaVersion: campaign,
    });
    expect(newerThanThisApp(versions(LIBRARY_SCHEMA_VERSION, CAMPAIGN_SCHEMA_VERSION))).toBe(false);
    expect(newerThanThisApp(versions(1, 1))).toBe(false);
    expect(newerThanThisApp(versions(LIBRARY_SCHEMA_VERSION + 1, CAMPAIGN_SCHEMA_VERSION))).toBe(
      true,
    );
    expect(newerThanThisApp(versions(LIBRARY_SCHEMA_VERSION, CAMPAIGN_SCHEMA_VERSION + 1))).toBe(
      true,
    );
  });
});
