import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import type * as FsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * While the sweep reads one note, the GM cuts a picture from another note it has not read yet
 * and pastes it into this one: the mention moves to a file already read. `onRead` stands in for
 * the GM, once.
 */
let onRead: ((path: string) => Promise<void>) | null = null;
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof FsPromises>();
  const readFile = (async (path: Parameters<typeof fs.readFile>[0], ...rest: never[]) => {
    const text = await fs.readFile(path, ...rest);
    const hook = onRead;
    if (hook && typeof path === 'string') await hook(path);
    return text;
  }) as typeof fs.readFile;
  return { ...fs, readFile, default: { ...fs, readFile } };
});

const { LibraryStore } = await import('../library/LibraryStore');
const { sweepUnusedMedia, UNUSED_AFTER_MS } = await import('./unusedMedia');

const SLUG = 'greyford';
const PICTURE = 'images/01JF0000000000000000000009.png';
const NOW = Date.now();

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'trifold-media-race-'));
});
afterEach(async () => {
  onRead = null;
  await rm(root, { recursive: true, force: true });
});

describe('sweepUnusedMedia while a note changes', () => {
  it('removes nothing when a file in the campaign cannot be read', async () => {
    const store = await LibraryStore.open(root);
    const campaign = join(root, 'campaigns', SLUG);
    await store.writeBytes(`campaigns/${SLUG}/${PICTURE}`, new Uint8Array(10));
    const old = (NOW - UNUSED_AFTER_MS - 60_000) / 1000;
    await utimes(join(campaign, PICTURE), old, old);
    await store.writeJson(`campaigns/${SLUG}/notes/a.json`, { body: 'Nothing here.' });
    onRead = async (path) => {
      if (path.endsWith('a.json')) throw Object.assign(new Error('locked'), { code: 'EBUSY' });
    };
    await expect(sweepUnusedMedia(store, SLUG, NOW)).rejects.toThrow('locked');
    expect(await readdir(join(campaign, 'images'))).toHaveLength(1);
  });

  it('keeps a picture whose mention moved to a note the walk had already read', async () => {
    const store = await LibraryStore.open(root);
    const campaign = join(root, 'campaigns', SLUG);
    await store.writeBytes(`campaigns/${SLUG}/${PICTURE}`, new Uint8Array(10));
    const old = (NOW - UNUSED_AFTER_MS - 60_000) / 1000;
    await utimes(join(campaign, PICTURE), old, old);
    await store.writeJson(`campaigns/${SLUG}/notes/a.json`, { body: 'The harbour.' });
    await store.writeJson(`campaigns/${SLUG}/notes/b.json`, { body: `![Map](${PICTURE})` });

    onRead = async (path) => {
      if (!path.endsWith('a.json')) return;
      onRead = null;
      await writeFile(
        join(campaign, 'notes', 'a.json'),
        JSON.stringify({ body: `![Map](${PICTURE})` }),
      );
      await writeFile(join(campaign, 'notes', 'b.json'), JSON.stringify({ body: 'Moved.' }));
    };
    const result = await sweepUnusedMedia(store, SLUG, NOW);
    expect(result.removed).toEqual([]);
  });
});
