import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LibraryStore } from '../library/LibraryStore';
import { testLogger } from '../test/support';
import { MusicRepository } from './repository';

const logger = testLogger();

/** A valid 16-bit mono PCM WAV of `seconds` at 8 kHz, silent. */
function wav(seconds: number): Buffer {
  const rate = 8000;
  const samples = Math.round(seconds * rate);
  const data = Buffer.alloc(samples * 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

describe('MusicRepository', () => {
  let root: string;
  let musicDir: string;
  let store: LibraryStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'trifold-music-'));
    musicDir = join(root, 'songs');
    await mkdir(join(musicDir, 'nested'), { recursive: true });
    await writeFile(join(musicDir, 'Tavern Night.wav'), wav(2));
    await writeFile(join(musicDir, 'nested', 'battle.wav'), wav(1));
    await writeFile(join(musicDir, 'notes.txt'), 'not audio');
    store = await LibraryStore.open(join(root, 'Library'));
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  it('scans folders recursively, reads durations and keeps files in place', async () => {
    const repo = new MusicRepository(store, logger);
    const progress: string[] = [];
    const view = await repo.addFolder(musicDir, (p) => progress.push(p.phase));
    expect(view.folders).toEqual([musicDir]);
    expect(view.tracks.map((t) => t.title).sort()).toEqual(['Tavern Night', 'battle']);
    const tavern = view.tracks.find((t) => t.title === 'Tavern Night')!;
    expect(tavern.durationSec).toBeCloseTo(2, 1);
    expect(tavern.available).toBe(true);
    expect(tavern.gainDb).toBeNull();
    expect(progress.at(-1)).toBe('done');
    expect(repo.trackPath(tavern.id)).toBe(join(musicDir, 'Tavern Night.wav'));
    expect(repo.trackPath('nope')).toBeNull();
    const onDisk = JSON.parse(
      await readFile(join(root, 'Library', 'music', 'library.json'), 'utf8'),
    );
    expect(onDisk.tracks).toHaveLength(2);
  });

  it('keeps edits across rescans and drops tracks whose files were deleted', async () => {
    const repo = new MusicRepository(store, logger);
    const first = await repo.addFolder(musicDir);
    const battle = first.tracks.find((t) => t.title === 'battle')!;
    const tavern = first.tracks.find((t) => t.title === 'Tavern Night')!;
    await repo.updateTrack(battle.id, { kind: 'ambience', tags: ['combat'], gainDb: -3.5 });
    const playlist = await repo.savePlaylist({
      schemaVersion: 1,
      id: '',
      name: 'Night',
      trackIds: [tavern.id, battle.id],
      shuffle: false,
      loop: true,
      createdAt: '2026-09-28T00:00:00.000Z',
      updatedAt: '2026-09-28T00:00:00.000Z',
    });
    await writeFile(join(musicDir, 'new.wav'), wav(3));
    await rm(join(musicDir, 'Tavern Night.wav'));
    const second = await repo.rescanForTest();
    expect(second.tracks.map((t) => t.title).sort()).toEqual(['battle', 'new']);
    const kept = second.tracks.find((t) => t.id === battle.id)!;
    expect(kept).toMatchObject({ kind: 'ambience', tags: ['combat'], gainDb: -3.5 });
    const [pruned] = await repo.listPlaylists();
    expect(pruned).toMatchObject({ id: playlist.id, trackIds: [battle.id] });
  });

  it('relinks a renamed or moved file to its track, keeping tags and playlists', async () => {
    const repo = new MusicRepository(store, logger);
    const first = await repo.addFolder(musicDir);
    const tavern = first.tracks.find((t) => t.title === 'Tavern Night')!;
    await repo.updateTrack(tavern.id, { tags: ['tavern'], gainDb: -2 });
    await rename(join(musicDir, 'Tavern Night.wav'), join(musicDir, 'nested', 'The Inn.wav'));
    const second = await repo.rescanForTest();
    expect(second.tracks).toHaveLength(2);
    const moved = second.tracks.find((t) => t.id === tavern.id)!;
    expect(moved).toMatchObject({
      title: 'The Inn',
      tags: ['tavern'],
      gainDb: -2,
      available: true,
    });
    expect(repo.trackPath(tavern.id)).toBe(join(musicDir, 'nested', 'The Inn.wav'));
  });

  it('relinks tracks scanned before sizes were stored when the rename stays in its folder', async () => {
    const repo = new MusicRepository(store, logger);
    await repo.addFolder(musicDir);
    const file = join(root, 'Library', 'music', 'library.json');
    const onDisk = JSON.parse(await readFile(file, 'utf8'));
    for (const t of onDisk.tracks) delete t.sizeBytes;
    await writeFile(file, JSON.stringify(onDisk));
    const legacy = new MusicRepository(store, logger);
    const tavern = (await legacy.view()).tracks.find((t) => t.title === 'Tavern Night')!;
    await rename(join(musicDir, 'Tavern Night.wav'), join(musicDir, 'Tavern Day.wav'));
    const after = await legacy.rescanForTest();
    expect(after.tracks.find((t) => t.id === tavern.id)?.title).toBe('Tavern Day');
    expect(after.tracks).toHaveLength(2);
  });

  it('leaves ambiguous renames alone and keeps tracks of an unreachable folder', async () => {
    const repo = new MusicRepository(store, logger);
    const first = await repo.addFolder(musicDir);
    const battle = first.tracks.find((t) => t.title === 'battle')!;
    // Two identical copies replace one file: neither is assumed to be the original.
    await rm(join(musicDir, 'nested', 'battle.wav'));
    await writeFile(join(musicDir, 'copy a.wav'), wav(1));
    await writeFile(join(musicDir, 'copy b.wav'), wav(1));
    const second = await repo.rescanForTest();
    expect(second.tracks.find((t) => t.id === battle.id)).toBeUndefined();
    expect(second.tracks.map((t) => t.title).sort()).toEqual(['Tavern Night', 'copy a', 'copy b']);

    await rm(musicDir, { recursive: true, force: true });
    const offline = await repo.rescanForTest();
    expect(offline.tracks).toHaveLength(3);
    expect(offline.tracks.every((t) => !t.available)).toBe(true);
  });

  it('removing a folder leaves a sibling whose name starts the same, and prunes playlists', async () => {
    const sibling = `${musicDir}2`;
    await mkdir(sibling, { recursive: true });
    await writeFile(join(sibling, 'march.wav'), wav(1));
    const repo = new MusicRepository(store, logger);
    await repo.addFolder(musicDir);
    const both = await repo.addFolder(sibling);
    const march = both.tracks.find((t) => t.title === 'march')!;
    const tavern = both.tracks.find((t) => t.title === 'Tavern Night')!;
    const playlist = await repo.savePlaylist({
      schemaVersion: 1,
      id: '',
      name: 'Mixed',
      trackIds: [tavern.id, march.id],
      shuffle: false,
      loop: true,
      createdAt: '2026-09-28T00:00:00.000Z',
      updatedAt: '2026-09-28T00:00:00.000Z',
    });
    const after = await repo.removeFolder(musicDir);
    expect(after.folders).toEqual([sibling]);
    expect(after.tracks.map((t) => t.id)).toEqual([march.id]);
    const kept = (await repo.listPlaylists()).find((p) => p.id === playlist.id)!;
    expect(kept.trackIds).toEqual([march.id]);
  });

  it('lists a file once when a folder and one inside it are both added', async () => {
    const repo = new MusicRepository(store, logger);
    const inner = join(musicDir, 'nested');
    await repo.addFolder(musicDir);
    const first = await repo.addFolder(inner);
    expect(first.tracks).toHaveLength(2);
    // A file that arrives later is under both folders: still one track.
    await writeFile(join(inner, 'later.wav'), wav(1));
    const second = await repo.rescanForTest();
    expect(second.tracks.filter((t) => t.title === 'later')).toHaveLength(1);
    // Taking the outer folder away keeps what the inner one still holds, ids and all.
    const battle = second.tracks.find((t) => t.title === 'battle')!;
    const after = await repo.removeFolder(musicDir);
    expect(after.tracks.map((t) => t.title).sort()).toEqual(['battle', 'later']);
    expect(after.tracks.find((t) => t.title === 'battle')!.id).toBe(battle.id);
  });

  it('forgets a folder with its tracks, and stores playlists as files', async () => {
    const repo = new MusicRepository(store, logger);
    await repo.addFolder(musicDir);
    const after = await repo.removeFolder(musicDir);
    expect(after.folders).toEqual([]);
    expect(after.tracks).toEqual([]);

    const saved = await repo.savePlaylist({
      schemaVersion: 1,
      id: '',
      name: 'Travel',
      trackIds: ['a', 'b'],
      shuffle: true,
      loop: true,
      createdAt: '2026-09-28T00:00:00.000Z',
      updatedAt: '2026-09-28T00:00:00.000Z',
    });
    expect(saved.id).not.toBe('');
    expect((await repo.listPlaylists()).map((p) => p.name)).toEqual(['Travel']);
    await repo.removePlaylist(saved.id);
    expect(await repo.listPlaylists()).toEqual([]);
  });

  it('refuses a playlist id that is not a plain name, on save and on remove', async () => {
    const repo = new MusicRepository(store, logger);
    // A file elsewhere in the Library that such an id would reach.
    await store.writeJson('music/other.json', { keep: true });
    const playlist = {
      schemaVersion: 1 as const,
      name: 'Travel',
      trackIds: [],
      shuffle: false,
      loop: true,
      createdAt: '2026-09-28T00:00:00.000Z',
      updatedAt: '2026-09-28T00:00:00.000Z',
    };
    for (const id of ['../other', 'a/b', 'a\b', '..', 'a.b']) {
      await expect(repo.savePlaylist({ ...playlist, id })).rejects.toThrow(/not a playlist id/);
      await expect(repo.removePlaylist(id)).rejects.toThrow(/not a playlist id/);
    }
    expect(JSON.parse(await readFile(store.resolvePath('music/other.json'), 'utf8'))).toEqual({
      keep: true,
    });
    expect(await repo.listPlaylists()).toEqual([]);
  });
});
