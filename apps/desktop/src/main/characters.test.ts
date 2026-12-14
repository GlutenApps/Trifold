import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHARACTER_SCHEMA_VERSION, type Character } from '@trifold/schema';

vi.mock('electron', () => ({ dialog: {} }));

import { CharactersRepository, createCharactersApi, readCharacterFile } from './characters';
import { LibraryStore } from './library/LibraryStore';
import { testLogger } from './test/support';

const logger = testLogger();
const now = '2026-11-23T00:00:00.000Z';
const aria = (extra: Partial<Character> = {}) =>
  ({
    schemaVersion: CHARACTER_SCHEMA_VERSION,
    id: 'C1',
    name: 'Aria',
    kind: 'external',
    createdAt: now,
    updatedAt: now,
    ...extra,
  }) as Character;

let dir: string;
let repo: CharactersRepository;
let store: LibraryStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trifold-characters-'));
  store = await LibraryStore.open(join(dir, 'Library'));
  repo = new CharactersRepository(store, logger);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('CharactersRepository (ADR 0068)', () => {
  it('starts empty, saves to characters/<id>.json, lists by name and removes', async () => {
    expect(await repo.list()).toEqual([]);
    const saved = await repo.save(aria({ numbers: { classText: 'Bard 4', level: 4 } as never }));
    expect(saved.numbers).toMatchObject({ classText: 'Bard 4', level: 4, maxHp: 10 });
    expect(saved.updatedAt).not.toBe(now);
    const file = JSON.parse(await readFile(join(dir, 'Library', 'characters', 'C1.json'), 'utf8'));
    expect(file).toMatchObject({
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      name: 'Aria',
      kind: 'external',
    });
    await repo.save(aria({ id: 'C2', name: 'Bren' }));
    await repo.save(aria({ id: 'C3', name: 'Aaron' }));
    expect((await repo.list()).map((c) => c.name)).toEqual(['Aaron', 'Aria', 'Bren']);
    await repo.remove('C1');
    expect((await repo.list()).map((c) => c.id)).toEqual(['C3', 'C2']);
  });

  it('names an unnamed character, and refuses a bad id or sheet link', async () => {
    expect((await repo.save(aria({ name: '   ' }))).name).toBe('Unnamed character');
    await expect(repo.save(aria({ id: '../x' }))).rejects.toThrow();
    await expect(repo.save(aria({ sheetUrl: 'file:///C:/x' }))).rejects.toThrow();
    await expect(repo.remove('../library')).rejects.toThrow();
  });

  it('skips a file it cannot read', async () => {
    await repo.save(aria());
    await writeFile(join(dir, 'Library', 'characters', 'bad.json'), '{"nope":1}');
    expect((await repo.list()).map((c) => c.id)).toEqual(['C1']);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('counts what it skips: files from a newer Trifold apart from damaged ones, left in place', async () => {
    await repo.save(aria());
    const folder = join(dir, 'Library', 'characters');
    expect(await repo.skipped()).toEqual({ newer: 0, unreadable: 0 });
    const newer = JSON.stringify({
      ...aria({ id: 'C2', name: 'Lamplighter' }),
      schemaVersion: CHARACTER_SCHEMA_VERSION + 1,
    });
    await writeFile(join(folder, 'C2.json'), newer);
    await writeFile(join(folder, 'bad.json'), '{"nope":1}');
    await writeFile(join(folder, 'torn.json'), '{"schemaVer');
    expect((await repo.list()).map((c) => c.id)).toEqual(['C1']);
    expect(await repo.skipped()).toEqual({ newer: 1, unreadable: 2 });
    expect(await readFile(join(folder, 'C2.json'), 'utf8')).toBe(newer);
    // Importing a character with the newer file's id makes a new one, never overwriting it.
    const imported = await repo.adopt(JSON.stringify(aria({ id: 'C2', name: 'Lamplighter' })));
    expect(imported.id).not.toBe('C2');
    expect(await readFile(join(folder, 'C2.json'), 'utf8')).toBe(newer);
  });

  it('refuses to save over a file a newer Trifold wrote, and leaves it as it is (main-data#10)', async () => {
    const folder = join(dir, 'Library', 'characters');
    await repo.save(aria());
    const newer = JSON.stringify({ ...aria(), schemaVersion: CHARACTER_SCHEMA_VERSION + 1 });
    await writeFile(join(folder, 'C1.json'), newer);
    await expect(repo.save(aria({ notes: 'From the older build' }))).rejects.toThrow(
      'C1.json was saved by a newer version of Trifold',
    );
    expect(await readFile(join(folder, 'C1.json'), 'utf8')).toBe(newer);
  });

  it('gets one character by id, and null for one missing, unreadable, misfiled or badly named', async () => {
    await repo.save(aria());
    const folder = join(dir, 'Library', 'characters');
    expect((await repo.get('C1'))?.name).toBe(aria().name);
    expect(await repo.get('C9')).toBeNull();
    expect(await repo.get('../library')).toBeNull();
    await writeFile(join(folder, 'C2.json'), '{"schemaVer');
    expect(await repo.get('C2')).toBeNull();
    await writeFile(join(folder, 'C3.json'), JSON.stringify(aria({ id: 'C4' })));
    expect(await repo.get('C3')).toBeNull();
  });

  it('says a character file from a newer Trifold needs an update, not that it is no character', () => {
    const newer = JSON.stringify({ ...aria(), schemaVersion: CHARACTER_SCHEMA_VERSION + 1 });
    expect(() => readCharacterFile(newer)).toThrow('saved by a newer version of Trifold');
  });

  it('imports a character file, as a new character when its id is taken', async () => {
    const first = await repo.adopt(JSON.stringify(aria()));
    expect(first.id).toBe('C1');
    const second = await repo.adopt(JSON.stringify(aria({ name: 'Aria again' })));
    expect(second.id).not.toBe('C1');
    expect((await repo.list()).map((c) => c.name)).toEqual(['Aria', 'Aria again']);
    await expect(repo.adopt('not json')).rejects.toThrow('not a Trifold character');
    await expect(repo.adopt('{"schemaVersion":1}')).rejects.toThrow('not a Trifold character');
  });

  it('reads a character file for New character to show, writing nothing', async () => {
    expect(readCharacterFile(JSON.stringify(aria()))).toMatchObject({ id: 'C1', name: 'Aria' });
    expect(await repo.list()).toEqual([]);
    expect(() => readCharacterFile('not json')).toThrow('not a Trifold character');
    expect(() => readCharacterFile('{"schemaVersion":1}')).toThrow('not a Trifold character');
  });
});

describe('a character’s picture and Duplicate', () => {
  const PNG = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
  const exists = (path: string) =>
    access(join(dir, 'Library', path)).then(
      () => true,
      () => false,
    );

  it('keeps one picture file per character: replaced, taken off or deleted, the old one goes', async () => {
    const first = await repo.writePortrait(PNG);
    expect(first).toMatch(/^characters\/portraits\/[0-9A-Z]{26}\.png$/);
    await repo.save(aria({ portrait: first }));
    const second = await repo.writePortrait(PNG);
    await repo.save(aria({ portrait: second }));
    expect(await exists(first)).toBe(false);
    expect(await exists(second)).toBe(true);
    await repo.save(aria());
    expect(await exists(second)).toBe(false);
    const third = await repo.writePortrait(PNG);
    await repo.save(aria({ portrait: third }));
    await repo.remove('C1');
    expect(await exists(third)).toBe(false);
    // Only a picture Trifold saved here.
    await expect(repo.save(aria({ portrait: 'campaigns/x/tokens/a.png' }))).rejects.toThrow(
      'picture',
    );
  });

  it('duplicates a character with a new id, “(copy)”, its own picture and no campaign', async () => {
    const portrait = await repo.writePortrait(PNG);
    await repo.save(
      aria({
        portrait,
        campaign: { campaignId: 'CAMP1', name: 'Greyford' },
        notes: 'Mine.',
        dead: true,
        archived: true,
      }),
    );
    const copy = await repo.duplicate('C1');
    expect(copy.id).not.toBe('C1');
    expect(copy.name).toBe('Aria (copy)');
    expect(copy.notes).toBe('Mine.');
    // Built for the same campaign: what it may be built from goes with it.
    expect(copy.campaign).toEqual({ campaignId: 'CAMP1', name: 'Greyford' });
    // A copy starts living and in the lists (ADR 0091).
    expect(copy).not.toHaveProperty('dead');
    expect(copy).not.toHaveProperty('archived');
    expect(copy.portrait).toBeDefined();
    expect(copy.portrait).not.toBe(portrait);
    expect(await readFile(join(dir, 'Library', copy.portrait!))).toEqual(Buffer.from(PNG));
    // Deleting the copy leaves the original's picture.
    await repo.remove(copy.id);
    expect(await exists(portrait)).toBe(true);
    await expect(repo.duplicate('nobody')).rejects.toThrow('no longer in the Library');
  });

  it('carries the picture inside an exported file, and writes it back on import', async () => {
    await repo.save(aria({ portrait: await repo.writePortrait(PNG), dead: true, archived: true }));
    const file = await repo.exported('C1');
    // Export and import keep both marks (ADR 0091).
    expect(file).toMatchObject({ dead: true, archived: true });
    expect(file.portrait).toBe(`data:image/png;base64,${Buffer.from(PNG).toString('base64')}`);
    const imported = await repo.adopt(JSON.stringify(file));
    expect(imported.id).not.toBe('C1');
    expect(imported).toMatchObject({ dead: true, archived: true });
    expect(imported.portrait).toMatch(/^characters\/portraits\//);
    expect(await readFile(join(dir, 'Library', imported.portrait!))).toEqual(Buffer.from(PNG));
    // A path from another Library is dropped, not kept dangling.
    const stray = await repo.adopt(JSON.stringify(aria({ id: 'C9', portrait: 'tokens/x.png' })));
    expect(stray.portrait).toBeUndefined();
  });
});

describe('createCharactersApi: the pairing move (ADR 0091)', () => {
  const marsh = { campaignId: 'c2', name: 'Marsh' };
  const api = (paired: Map<string, { campaignId: string; name: string }>) =>
    createCharactersApi(
      { requireStore: () => store } as never,
      logger,
      () => undefined,
      async () => paired,
    ).characters;

  it('moves a paired character from its file as it is now, after a save in flight', async () => {
    await repo.save(aria());
    const characters = api(new Map([['C1', marsh]]));
    // The console saves a new name while the list is being read.
    const [listed] = await Promise.all([
      characters.list(),
      characters.save(aria({ name: 'Aria Vell' })),
    ]);
    expect(listed.find((c) => c.id === 'C1')).toMatchObject({ campaign: marsh });
    expect(await repo.get('C1')).toMatchObject({ name: 'Aria Vell', campaign: marsh });
  });

  it('lists every character when one move cannot be written', async () => {
    await repo.save(aria());
    await repo.save(aria({ id: 'C2', name: 'Bren' }));
    const characters = api(new Map([['C1', marsh]]));
    const write = vi.spyOn(store, 'writeJson').mockRejectedValueOnce(new Error('disk full'));
    const listed = await characters.list();
    expect(listed.map((c) => c.name)).toEqual(['Aria', 'Bren']);
    expect(listed[0]).toMatchObject({ campaign: marsh });
    write.mockRestore();
    // Tried again at the next listing.
    await characters.list();
    expect(await repo.get('C1')).toMatchObject({ campaign: marsh });
  });
});
