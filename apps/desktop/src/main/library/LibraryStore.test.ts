import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Source } from '@trifold/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileTooNewError, LIBRARY_LAYOUT, LibraryStore } from './LibraryStore';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trifold-library-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('LibraryStore.open', () => {
  it('creates the folder layout and a default library.json', async () => {
    const root = join(dir, 'My Library');
    const store = await LibraryStore.open(root);
    expect(store.root).toBe(root);
    const entries = await readdir(root);
    for (const folder of LIBRARY_LAYOUT) {
      expect(entries).toContain(folder.split('/')[0]);
    }
    const settings = JSON.parse(await readFile(join(root, 'library.json'), 'utf8'));
    expect(settings.schemaVersion).toBe(6);
    expect(store.getSettings().theme).toBe('dark');
  });

  it('reads an existing library.json and keeps its values', async () => {
    const root = join(dir, 'lib');
    const first = await LibraryStore.open(root);
    await first.updateSettings({ theme: 'light', playerDisplayId: 7 });

    const second = await LibraryStore.open(root);
    expect(second.getSettings().theme).toBe('light');
    expect(second.getSettings().playerDisplayId).toBe(7);
  });

  it('keeps both of two settings changes made at the same time', async () => {
    const root = join(dir, 'busy');
    const store = await LibraryStore.open(root);
    // Neither waits for the other, as when the console saves its layout while a setting changes.
    await Promise.all([
      store.updateSettings({ playerDisplayId: 7 }),
      store.updateSettings({ theme: 'light' }),
    ]);
    expect(store.getSettings()).toMatchObject({ playerDisplayId: 7, theme: 'light' });
    const reopened = await LibraryStore.open(root);
    expect(reopened.getSettings()).toMatchObject({ playerDisplayId: 7, theme: 'light' });
  });

  it('gives a change that reads before it writes the settings as they are on its turn', async () => {
    const store = await LibraryStore.open(join(dir, 'opened'));
    const open = (id: string, at: string) =>
      store.updateSettings((s) => ({ campaignOpenedAt: { ...s.campaignOpenedAt, [id]: at } }));
    // Two campaigns opened in quick succession: neither entry is lost.
    await Promise.all([
      open('c1', '2026-11-24T10:00:00.000Z'),
      open('c2', '2026-11-24T10:01:00.000Z'),
    ]);
    expect(store.getSettings().campaignOpenedAt).toEqual({
      c1: '2026-11-24T10:00:00.000Z',
      c2: '2026-11-24T10:01:00.000Z',
    });
  });

  it('rejects a library.json from a newer app', async () => {
    const root = join(dir, 'newer');
    await LibraryStore.open(root);
    await writeFile(join(root, 'library.json'), JSON.stringify({ schemaVersion: 99 }));
    await expect(LibraryStore.open(root)).rejects.toThrow(/newer than this app/);
  });
});

describe('LibraryStore paths and json', () => {
  it('writes and reads validated JSON inside the Library', async () => {
    const store = await LibraryStore.open(join(dir, 'lib'));
    const source = {
      schemaVersion: 1,
      id: 'src1',
      name: 'Test',
      kind: 'xml',
      license: { nonSrd: false, attribution: null },
      importedAt: '2026-09-27T00:00:00.000Z',
    };
    await store.writeJson('sources/src1/source.json', source);
    const read = await store.readJson('sources/src1/source.json', Source, 'source');
    expect(read.name).toBe('Test');
    expect(read.enabled).toBe(true);
  });

  it('keeps a file it cannot read beside where a new one will go, and says nothing of a missing one', async () => {
    const store = await LibraryStore.open(join(dir, 'Library'));
    const warned: string[] = [];
    const warn = (m: string) => warned.push(m);
    expect(await store.readJsonOrSetAside('music/library.json', Source, 'source', warn)).toBeNull();
    expect(warned).toEqual([]);

    await store.writeText('music/library.json', '{ "half": ');
    expect(await store.readJsonOrSetAside('music/library.json', Source, 'source', warn)).toBeNull();
    const files = await readdir(join(store.root, 'music'));
    const aside = files.find((f) => f.startsWith('library.json.unreadable-'));
    expect(aside).toBeDefined();
    expect(files).not.toContain('library.json');
    expect(await readFile(join(store.root, 'music', aside!), 'utf8')).toBe('{ "half": ');
    expect(warned).toEqual([expect.stringContaining(`was kept as music/${aside}`)]);
  });

  it('leaves a file from a newer Trifold where it is and refuses it, telling the banner why', async () => {
    const store = await LibraryStore.open(join(dir, 'Library'));
    const warned: string[] = [];
    const newer = JSON.stringify({ schemaVersion: 99, id: 'x' });
    await store.writeText('music/library.json', newer);
    const read = store.readJsonOrSetAside('music/library.json', Source, 'source', (m) =>
      warned.push(m),
    );
    await expect(read).rejects.toBeInstanceOf(FileTooNewError);
    await expect(read).rejects.toThrow(
      'library.json was saved by a newer version of Trifold, so this one leaves it as it is. Update Trifold to use it.',
    );
    expect(await readdir(join(store.root, 'music'))).toEqual(['library.json', 'playlists']);
    expect(await readFile(join(store.root, 'music', 'library.json'), 'utf8')).toBe(newer);
    expect(warned).toEqual([]);
  });

  it('refuses paths that escape the root', async () => {
    const store = await LibraryStore.open(join(dir, 'lib'));
    expect(() => store.resolvePath('../outside.json')).toThrow(/escapes/);
    expect(() => store.resolvePath('sources/../../x')).toThrow(/escapes/);
    expect(store.resolvePath('.')).toBe(store.root);
  });
});

describe('LibraryStore removes and imports', () => {
  it('removes a folder and all in it, and marks the Library changed', async () => {
    const store = await LibraryStore.open(join(dir, 'lib'));
    await store.writeText('sources/s1/records.jsonl', '{}');
    await store.writeText('sources/s1/deep/more.txt', 'more');
    store.lastWriteAt = null;

    await store.removeDir('sources/s1');
    expect(await readdir(join(store.root, 'sources'))).toEqual([]);
    expect(store.lastWriteAt).not.toBeNull();
  });

  it('does not mind a folder or a file that is already gone', async () => {
    const store = await LibraryStore.open(join(dir, 'lib'));
    await expect(store.removeDir('sources/never')).resolves.toBeUndefined();
    await expect(store.removeFile('sources/never/source.json')).resolves.toBeUndefined();
    expect(store.lastWriteAt).not.toBeNull();
  });

  it('refuses to remove the Library itself or anything outside it', async () => {
    const store = await LibraryStore.open(join(dir, 'lib'));
    await mkdir(join(dir, 'outside'));
    await writeFile(join(dir, 'outside', 'keep.txt'), 'keep');
    store.lastWriteAt = null;

    await expect(store.removeDir('.')).rejects.toThrow(/not a folder inside the Library/);
    await expect(store.removeDir('')).rejects.toThrow(/not a folder inside the Library/);
    await expect(store.removeDir('sources/..')).rejects.toThrow(/not a folder inside the Library/);
    await expect(store.removeDir('../outside')).rejects.toThrow(/escapes/);
    await expect(store.removeFile('../outside/keep.txt')).rejects.toThrow(/escapes/);

    expect(await readFile(join(dir, 'outside', 'keep.txt'), 'utf8')).toBe('keep');
    expect((await stat(join(store.root, 'library.json'))).isFile()).toBe(true);
    expect(store.lastWriteAt).toBeNull();
  });

  it('copies a file in from outside, creating the folders above it and leaving no temp file', async () => {
    const store = await LibraryStore.open(join(dir, 'lib'));
    // Larger than one stream chunk, so the copy is more than a single write.
    const bytes = Buffer.alloc(300_000, 7);
    bytes.write('start', 0);
    bytes.write('end', bytes.length - 3);
    const source = join(dir, 'picked.bin');
    await writeFile(source, bytes);
    store.lastWriteAt = null;

    await store.importFile(source, 'campaigns/one/images/map.png');
    const folder = join(store.root, 'campaigns', 'one', 'images');
    expect(await readdir(folder)).toEqual(['map.png']);
    expect((await readFile(join(folder, 'map.png'))).equals(bytes)).toBe(true);
    expect(await readFile(source)).toHaveLength(bytes.length);
    expect(store.lastWriteAt).not.toBeNull();
  });

  it('replaces the file already there when one is copied in', async () => {
    const store = await LibraryStore.open(join(dir, 'lib'));
    await store.writeText('sources/s1/original.xml', '<old/>');
    const source = join(dir, 'new.xml');
    await writeFile(source, '<new/>');

    await store.importFile(source, 'sources/s1/original.xml');
    expect(await readFile(join(store.root, 'sources', 's1', 'original.xml'), 'utf8')).toBe(
      '<new/>',
    );
    expect(await readdir(join(store.root, 'sources', 's1'))).toEqual(['original.xml']);
  });

  it('leaves nothing behind when the file to copy in is missing or the target is outside', async () => {
    const store = await LibraryStore.open(join(dir, 'lib'));
    const source = join(dir, 'real.txt');
    await writeFile(source, 'real');
    store.lastWriteAt = null;

    await expect(store.importFile(join(dir, 'gone.txt'), 'art/x/gone.txt')).rejects.toThrow();
    expect(await readdir(join(store.root, 'art', 'x'))).toEqual([]);
    await expect(store.importFile(source, '../escaped.txt')).rejects.toThrow(/escapes/);
    expect(await readdir(dir)).not.toContain('escaped.txt');
    expect(store.lastWriteAt).toBeNull();
  });
});
