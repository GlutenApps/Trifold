import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigStore, CONFIG_TOO_NEW, configSetAsideNote } from './appConfig';
import { testLogger } from './test/support';

let dir: string;
const logger = testLogger();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'trifold-config-'));
  vi.clearAllMocks();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('AppConfigStore', () => {
  it('starts from defaults when the file is missing, without warning', async () => {
    const store = await AppConfigStore.load(join(dir, 'config.json'), logger);
    expect(store.get().libraryPath).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('persists updates and reloads them', async () => {
    const file = join(dir, 'config.json');
    const store = await AppConfigStore.load(file, logger);
    await store.update({ libraryPath: 'C:\\Libraries\\One' });
    expect(JSON.parse(await readFile(file, 'utf8')).libraryPath).toBe('C:\\Libraries\\One');

    const reloaded = await AppConfigStore.load(file, logger);
    expect(reloaded.get().libraryPath).toBe('C:\\Libraries\\One');
  });

  it('keeps both changes when two updates overlap, and idle waits for them', async () => {
    const file = join(dir, 'config.json');
    const store = await AppConfigStore.load(file, logger);
    const bounds = { x: 1, y: 2, width: 800, height: 600, maximized: false };
    void store.update({ consoleWindow: bounds });
    void store.update({ libraryPath: 'C:\\Libraries\\Two' });
    await store.idle();
    const saved = JSON.parse(await readFile(file, 'utf8'));
    expect(saved.consoleWindow).toEqual(bounds);
    expect(saved.libraryPath).toBe('C:\\Libraries\\Two');
  });

  it('clears temp files a cut-off write left behind, but not fresh ones', async () => {
    const file = join(dir, 'config.json');
    const stale = join(dir, 'config.json.4242.0a1b2c3d.tmp');
    const fresh = join(dir, 'config.json.4343.deadbeef.tmp');
    const other = join(dir, 'other.json.4242.0a1b2c3d.tmp');
    for (const f of [stale, fresh, other]) await writeFile(f, '{}');
    const old = new Date(Date.now() - 5 * 60_000);
    await utimes(stale, old, old);
    await utimes(other, old, old);
    await AppConfigStore.load(file, logger);
    const left = (await readdir(dir)).sort();
    expect(left).toEqual(['config.json.4343.deadbeef.tmp', 'other.json.4242.0a1b2c3d.tmp']);
    expect(logger.info).toHaveBeenCalledWith('removed 1 leftover config.json temp file(s)');
  });

  it('keeps a corrupt file under another name, starts from defaults and says so', async () => {
    const file = join(dir, 'config.json');
    await writeFile(file, '{ not json');
    const store = await AppConfigStore.load(file, logger);
    expect(store.get()).toMatchObject({ schemaVersion: 1, libraryPath: null });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    const aside = (await readdir(dir)).find((f) => f.startsWith('config.json.unreadable-'));
    expect(aside).toBeDefined();
    expect(await readFile(join(dir, aside!), 'utf8')).toBe('{ not json');
    expect(store.note).toBe(configSetAsideNote(aside!));
    expect(store.readOnly).toBe(false);
    // The defaults are saved in its place as usual.
    await store.update({ libraryPath: 'C:\\Libraries\\Fresh' });
    expect(JSON.parse(await readFile(file, 'utf8')).libraryPath).toBe('C:\\Libraries\\Fresh');
  });

  it('uses a newer file as far as it understands it, and never writes over it', async () => {
    const file = join(dir, 'config.json');
    const newer = JSON.stringify({
      schemaVersion: 99,
      libraryPath: 'C:\\Libraries\\One',
      somethingNew: { kept: true },
    });
    await writeFile(file, newer);
    const store = await AppConfigStore.load(file, logger);
    expect(store.get().libraryPath).toBe('C:\\Libraries\\One');
    expect(store.note).toBe(CONFIG_TOO_NEW);
    expect(store.readOnly).toBe(true);
    // Changes last for the session only.
    const next = await store.update({ libraryPath: 'C:\\Libraries\\Two' });
    expect(next.libraryPath).toBe('C:\\Libraries\\Two');
    expect(store.get().libraryPath).toBe('C:\\Libraries\\Two');
    await store.idle();
    expect(await readFile(file, 'utf8')).toBe(newer);
    expect(await readdir(dir)).toEqual(['config.json']);
  });

  it('reads as usual with no note', async () => {
    const file = join(dir, 'config.json');
    await (await AppConfigStore.load(file, logger)).update({ libraryPath: 'C:\\L' });
    const store = await AppConfigStore.load(file, logger);
    expect(store.note).toBeNull();
    expect(store.readOnly).toBe(false);
  });
});
