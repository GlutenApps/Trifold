import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LibraryStore } from './library/LibraryStore';
import { testLogger } from './test/support';
import { NoteTemplatesRepository, SESSION_PREP_TEMPLATE } from './noteTemplates';

const logger = testLogger();
let dir: string;
let store: LibraryStore;
let repo: NoteTemplatesRepository;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trifold-templates-'));
  store = await LibraryStore.open(join(dir, 'Library'));
  repo = new NoteTemplatesRepository(store, logger);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('NoteTemplatesRepository', () => {
  it('seeds the session-prep template once, as a file the DM can delete for good', async () => {
    const first = await repo.list();
    expect(first.map((t) => t.name)).toEqual([SESSION_PREP_TEMPLATE.name]);
    expect(first[0]?.body).toContain('## Secrets and clues');
    expect(await readdir(join(dir, 'Library', 'templates', 'notes'))).toHaveLength(1);

    await repo.remove(first[0]!.id);
    expect(await repo.list()).toEqual([]);
    // Asking again does not bring it back.
    expect(await repo.list()).toEqual([]);
  });

  it('saves new and edited templates and lists them oldest first', async () => {
    await repo.list();
    const mine = await repo.save({
      schemaVersion: 1,
      id: '',
      name: '  Dungeon room  ',
      body: '## Entrances\n\n## What is here',
      createdAt: '',
      updatedAt: '',
    });
    expect(mine.name).toBe('Dungeon room');
    expect(mine.id).not.toBe('');

    await repo.save({ ...mine, body: '## Entrances\n\n## What is here\n\n## Treasure' });
    const listed = await repo.list();
    expect(listed.map((t) => t.name)).toEqual(['Session prep', 'Dungeon room']);
    expect(listed[1]?.body).toContain('## Treasure');
    expect(listed[1]?.createdAt).toBe(mine.createdAt);
  });

  it('counts deleting a template as a change to the Library, for the backup made on closing', async () => {
    const [seeded] = await repo.list();
    // As in a session that has changed nothing yet.
    store.lastWriteAt = null;

    await repo.remove(seeded!.id);
    expect(store.lastWriteAt).not.toBeNull();
    expect(await readdir(join(dir, 'Library', 'templates', 'notes'))).toEqual([]);
  });

  it('refuses a template id that is not a plain name, on save and on remove', async () => {
    const [seeded] = await repo.list();
    // A file elsewhere in the Library that such an id would reach.
    await store.writeJson('templates/other.json', { keep: true });
    for (const id of ['../other', 'a/b', 'a\b', '..', 'a.b']) {
      await expect(repo.save({ ...seeded!, id })).rejects.toThrow(/not a note template id/);
      await expect(repo.remove(id)).rejects.toThrow(/not a note template id/);
    }
    expect(JSON.parse(await readFile(store.resolvePath('templates/other.json'), 'utf8'))).toEqual({
      keep: true,
    });
    expect(await readdir(join(dir, 'Library', 'templates', 'notes'))).toHaveLength(1);
  });
});
