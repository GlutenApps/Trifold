import { createWriteStream } from 'node:fs';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BackupService,
  COPY_SUBFOLDER,
  copiesToPrune,
  RestoreInterrupted,
  stamp,
  type BackupCopyTarget,
} from './backups';
import { LibraryStore } from './library/LibraryStore';
import { testLogger } from './test/support';

const logger = testLogger();

function entriesOf(zipPath: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const names: string[] = [];
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) return reject(err);
      zipfile.on('entry', (entry: yauzl.Entry) => {
        names.push(entry.fileName);
        zipfile.readEntry();
      });
      zipfile.on('end', () => resolve(names.sort()));
      zipfile.readEntry();
    });
  });
}

async function makeZip(target: string, files: Record<string, string>): Promise<string> {
  const zip = new yazl.ZipFile();
  for (const [path, body] of Object.entries(files)) zip.addBuffer(Buffer.from(body), path);
  zip.end();
  await pipeline(zip.outputStream, createWriteStream(target));
  return target;
}

/** Every file under the Library except backups, with its contents: the Library's state. */
async function snapshot(root: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    const path = join(entry.parentPath, entry.name);
    const rel = relative(root, path).split(sep).join('/');
    if (!entry.isFile() || rel.startsWith('backups/') || rel.endsWith('.zip')) continue;
    out[rel] = await readFile(path, 'utf8');
  }
  return out;
}

async function restoreFolders(root: string): Promise<string[]> {
  return (await readdir(root)).filter((n) => n.startsWith('.restore')).sort();
}

describe('BackupService', () => {
  let root: string;
  let store: LibraryStore;
  let service: BackupService;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'trifold-backup-'));
    store = await LibraryStore.open(root);
    await mkdir(join(root, 'campaigns', 'one'), { recursive: true });
    await writeFile(join(root, 'campaigns', 'one', 'campaign.json'), '{"name":"one"}');
    await writeFile(join(root, 'music', 'library.json'), '{"tracks":[]}');
    await writeFile(join(root, 'index.sqlite'), 'binary');
    await writeFile(join(root, 'logs', 'today.log'), 'log');
    await writeFile(join(root, 'campaigns', 'one', 'campaign.json.tmp'), 'partial');
    service = new BackupService(store, logger);
  });

  afterEach(() => rm(root, { recursive: true, force: true }));

  it('zips everything except the index, logs, backups and temp files, plus a manifest', async () => {
    const info = await service.create('manual');
    expect(info?.kind).toBe('manual');
    const names = await entriesOf(join(root, 'backups', info!.name));
    expect(names).toEqual([
      'campaigns/one/campaign.json',
      'library.json',
      'manifest.json',
      'music/library.json',
    ]);
  });

  // Saves keep happening while a backup runs. A file that changes or disappears between the
  // listing and its read must never escape as an uncaught error: in Electron's main process that
  // opens a modal error box and stops the app.
  it('tries again when a file vanishes mid-backup', async () => {
    const victim = join(root, 'campaigns', 'one', 'gone.json');
    await writeFile(victim, '{"soon":"deleted"}');
    const listing = service as unknown as {
      walk: (root: string) => Promise<string[]>;
    };
    const walk = listing.walk.bind(service);
    let first = true;
    listing.walk = async (dir) => {
      const files = await walk(dir);
      if (first) {
        first = false;
        await rm(victim);
      }
      return files;
    };
    const info = await service.create('manual');
    const names = await entriesOf(join(root, 'backups', info!.name));
    expect(names).toContain('campaigns/one/campaign.json');
    expect(names).not.toContain('campaigns/one/gone.json');
    expect(await readdir(join(root, 'backups'))).toEqual([info!.name]);
  });

  it('rejects, leaving no partial zip, when a file cannot be read on any attempt', async () => {
    const listing = service as unknown as {
      walk: (root: string) => Promise<string[]>;
    };
    const walk = listing.walk.bind(service);
    listing.walk = async (dir) => [...(await walk(dir)), 'campaigns/one/never.json'];
    await expect(service.create('manual')).rejects.toThrow(/never\.json|ENOENT/);
    expect(await readdir(join(root, 'backups'))).toEqual([]);
    // The failure leaves the service usable.
    listing.walk = walk;
    await expect(service.create('manual')).resolves.toMatchObject({ kind: 'manual' });
  });

  it('names a backup in UTC, and never writes one over another made in the same second', async () => {
    // 20:30:15 in a zone five hours behind UTC is the next day in UTC: the name follows UTC.
    expect(stamp(new Date('2026-12-04T20:30:15-05:00'))).toBe('2026-12-05-013015');
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T01:30:15Z') });
    try {
      const first = await service.create('manual');
      const second = await service.create('manual');
      expect(first!.name).toBe('2026-12-05-013015.zip');
      expect(second!.name).toBe('2026-12-05-013016.zip');
      expect((await readdir(join(root, 'backups'))).sort()).toEqual([first!.name, second!.name]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('describes itself in a manifest that inspect reads back', async () => {
    const info = await service.create('manual');
    const file = await service.inspect(join(root, 'backups', info!.name));
    expect(file.problem).toBeNull();
    expect(file.manifest).toMatchObject({
      kind: 'library',
      counts: { campaigns: 1, homebrew: 0, sources: 0 },
    });
  });

  it('writes one daily zip per day and prunes old ones', async () => {
    const first = await service.runDailyIfDue(14);
    expect(first?.kind).toBe('daily');
    expect(await service.runDailyIfDue(14)).toBeNull();
    const old = join(root, 'backups', '2020-01-01.zip');
    await writeFile(old, 'x');
    const past = new Date('2020-01-01T00:00:00Z');
    await utimes(old, past, past);
    await service.runDailyIfDue(14);
    const names = (await service.list()).map((b) => b.name);
    expect(names).toEqual([first!.name]);
  });

  it('replaces the Library with a backup after a safety zip, refusing escapes', async () => {
    const backup = await service.create('manual');
    await writeFile(join(root, 'campaigns', 'one', 'campaign.json'), '{"name":"changed"}');
    await mkdir(join(root, 'campaigns', 'two'), { recursive: true });
    await writeFile(join(root, 'campaigns', 'two', 'campaign.json'), '{"name":"two"}');
    const result = await service.restore(backup!.name);
    expect(result.restored).toBe(3);
    expect(result.safety).toMatch(/-pre-restore\.zip$/);
    expect(await restoreFolders(root)).toEqual([]);
    expect(await readFile(join(root, 'campaigns', 'one', 'campaign.json'), 'utf8')).toBe(
      '{"name":"one"}',
    );
    // Replace, not merge: a campaign made after the backup is gone (it is in the safety zip).
    expect(await readdir(join(root, 'campaigns'))).toEqual(['one']);
    // The manifest describes the zip; it is never written into the Library.
    await expect(stat(join(root, 'manifest.json'))).rejects.toThrow();
    // Logs and backups are never cleared.
    expect(await readFile(join(root, 'logs', 'today.log'), 'utf8')).toBe('log');
    const kinds = (await service.list()).map((b) => b.kind).sort();
    expect(kinds).toEqual(['manual', 'preRestore']);
    await expect(service.restore('../evil.zip')).rejects.toThrow('Not a backup file');
  });

  it('empties a Library folder the backup holds nothing of, and leaves the DM’s own files', async () => {
    const backup = await service.create('manual');
    // Made after the backup, in a folder that was empty then: no zip entry names it.
    await mkdir(join(root, 'characters'), { recursive: true });
    await writeFile(join(root, 'characters', 'later.json'), '{}');
    await writeFile(join(root, 'my-own-notes.txt'), 'mine');
    await service.restore(backup!.name);
    await expect(stat(join(root, 'characters', 'later.json'))).rejects.toThrow();
    expect(await readFile(join(root, 'my-own-notes.txt'), 'utf8')).toBe('mine');
  });

  it('leaves the Library exactly as it was when the backup fails to unpack part-way', async () => {
    const before = await snapshot(root);
    // An entry that is a file where a later entry needs a folder: extraction fails half done.
    const broken = await makeZip(join(root, 'broken.zip'), {
      'library.json': await readFile(join(root, 'library.json'), 'utf8'),
      homebrew: 'not a folder',
      'homebrew/a.json': '{}',
    });
    const failure = await service.restoreFile(broken).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(RestoreInterrupted);
    expect((failure as Error).message).toMatch(/Library is unchanged/);
    expect(await snapshot(root)).toEqual(before);
    expect(await restoreFolders(root)).toEqual([]);
  });

  it('moves every swapped entry back when a move fails part-way through the swap', async () => {
    const backup = await service.create('manual');
    await writeFile(join(root, 'campaigns', 'one', 'campaign.json'), '{"name":"changed"}');
    await mkdir(join(root, 'characters'), { recursive: true });
    await writeFile(join(root, 'characters', 'later.json'), '{}');
    const before = await snapshot(root);
    let moves = 0;
    const flaky = new BackupService(store, logger, {
      appVersion: '',
      rename: async (from, to) => {
        // The first entries swap; then a file held open stops the next move.
        moves += 1;
        if (moves === 4)
          throw Object.assign(new Error('held by another program'), { code: 'EBUSY' });
        await rename(from, to);
      },
    });
    const failure = await flaky.restore(backup!.name).catch((err: unknown) => err);
    expect(moves).toBeGreaterThan(4);
    expect(failure).not.toBeInstanceOf(RestoreInterrupted);
    expect((failure as Error).message).toMatch(/Library is unchanged.*held by another program/);
    expect(await snapshot(root)).toEqual(before);
    expect(await restoreFolders(root)).toEqual([]);
  });

  it('keeps what it replaced, and names the safety zip, when a move back fails too', async () => {
    const backup = await service.create('manual');
    let moves = 0;
    const stuck = new BackupService(store, logger, {
      appVersion: '',
      rename: async (from, to) => {
        moves += 1;
        if (moves >= 4) throw new Error('disk gone');
        await rename(from, to);
      },
    });
    const failure = await stuck.restore(backup!.name).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(RestoreInterrupted);
    expect((failure as Error).message).toMatch(/saved as \S+-pre-restore\.zip;/);
    // The only copy of what did not move back stays in the old folder.
    const left = await restoreFolders(root);
    expect(left.some((n) => n.startsWith('.restore-old-'))).toBe(true);
  });

  it('leaves no working folder after a restore, and never backs one up', async () => {
    await mkdir(join(root, '.restore-old-x', 'campaigns'), { recursive: true });
    await writeFile(join(root, '.restore-old-x', 'campaigns', 'stale.json'), '{}');
    const backup = await service.create('manual');
    const names = await entriesOf(join(root, 'backups', backup!.name));
    expect(names.some((n) => n.startsWith('.restore'))).toBe(false);
    await rm(join(root, '.restore-old-x'), { recursive: true });
    await service.restore(backup!.name);
    expect(await restoreFolders(root)).toEqual([]);
  });

  it('at open, clears what a restore left unless its swap stopped part-way', async () => {
    const make = async (name: string) => {
      await mkdir(join(root, name, 'campaigns'), { recursive: true });
      await writeFile(join(root, name, 'campaigns', 'x.json'), '{}');
    };
    await make('.restore-a'); // extract never finished
    await make('.restore-old-b'); // swap finished, clean-up did not
    await make('.restore-c'); // swap stopped part-way
    await make('.restore-old-c');
    await service.tidyRestoreLeftovers();
    expect(await restoreFolders(root)).toEqual(['.restore-c', '.restore-old-c']);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('.restore-old-c holds'));
  });

  it('lists a stopped restore with the pre-restore zip made just before it, until deleted', async () => {
    await mkdir(join(root, 'backups'), { recursive: true });
    for (const name of [
      '2026-12-01-090000-pre-restore.zip',
      '2026-12-01-100000-pre-restore.zip', // the one just before
      '2026-12-01-100001.zip', // manual, not a pre-restore zip
      '2026-12-01-110000-pre-restore.zip', // after it
    ]) {
      await writeFile(join(root, 'backups', name), '');
    }
    const id = '2026-12-01-100000-abc123';
    await mkdir(join(root, `.restore-${id}`, 'campaigns'), { recursive: true });
    await mkdir(join(root, `.restore-old-${id}`, 'campaigns'), { recursive: true });
    await mkdir(join(root, '.restore-old-finished')); // not stopped: no staging beside it

    expect(await service.interruptedRestores()).toEqual([
      {
        id,
        startedAt: '2026-12-01T10:00:00.000Z',
        safety: '2026-12-01-100000-pre-restore.zip',
        folders: [`.restore-old-${id}`, `.restore-${id}`],
      },
    ]);
    await service.removeInterruptedRestore(id);
    expect(await service.interruptedRestores()).toEqual([]);
    expect(await restoreFolders(root)).toEqual(['.restore-old-finished']);
  });

  it('names no pre-restore zip for a stopped restore when none is older', async () => {
    const id = '2026-12-01-100000-abc123';
    await mkdir(join(root, `.restore-${id}`));
    await mkdir(join(root, `.restore-old-${id}`));
    const [stopped] = await service.interruptedRestores();
    expect(stopped?.safety).toBeNull();
  });

  it('restores a zip from anywhere on disk', async () => {
    const backup = await service.create('manual');
    const elsewhere = await mkdtemp(join(tmpdir(), 'trifold-elsewhere-'));
    try {
      const copy = join(elsewhere, 'from-old-laptop.zip');
      await writeFile(copy, await readFile(join(root, 'backups', backup!.name)));
      await rm(join(root, 'campaigns', 'one'), { recursive: true });
      await service.restoreFile(copy);
      expect(await readFile(join(root, 'campaigns', 'one', 'campaign.json'), 'utf8')).toBe(
        '{"name":"one"}',
      );
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it('refuses a newer, a campaign or a foreign zip before changing anything', async () => {
    const manifest = (patch: object) =>
      JSON.stringify({
        kind: 'library',
        appVersion: '9.0.0',
        librarySchemaVersion: 1,
        campaignSchemaVersion: 1,
        createdAt: '2026-11-07T00:00:00Z',
        counts: { campaigns: 0, homebrew: 0, sources: 0 },
        ...patch,
      });
    const newer = await makeZip(join(root, 'newer.zip'), {
      'manifest.json': manifest({ librarySchemaVersion: 999 }),
      'library.json': '{}',
    });
    const campaign = await makeZip(join(root, 'campaign.zip'), {
      'manifest.json': manifest({ kind: 'campaign' }),
    });
    const foreign = await makeZip(join(root, 'photos.zip'), { 'cat.jpg': 'meow' });
    const legacy = await makeZip(join(root, 'legacy.zip'), { 'library.json': '{}' });

    expect((await service.inspect(newer)).problem).toMatch(/newer Trifold \(9\.0\.0\)/);
    expect((await service.inspect(campaign)).problem).toMatch(/campaign export/);
    expect((await service.inspect(foreign)).problem).toMatch(/Not a Trifold Library backup/);
    // A zip from before manifests still restores.
    expect((await service.inspect(legacy)).problem).toBeNull();

    await expect(service.restoreFile(newer)).rejects.toThrow(/newer Trifold/);
    expect(await readFile(join(root, 'campaigns', 'one', 'campaign.json'), 'utf8')).toBe(
      '{"name":"one"}',
    );
    expect(await service.list()).toEqual([]);
  });

  it('writes an on-close zip only when the session changed the Library', async () => {
    expect(await service.runOnQuitIfChanged(14)).toBeNull();
    await service.create('daily');
    await new Promise((done) => setTimeout(done, 20));
    await store.writeJson('campaigns/one/campaign.json', { name: 'edited' });
    const quit = await service.runOnQuitIfChanged(14);
    expect(quit?.kind).toBe('quit');
    expect(quit?.name).toMatch(/^\d{4}-\d{2}-\d{2}-quit\.zip$/);
    // Nothing written since: no second one.
    expect(await service.runOnQuitIfChanged(14)).toBeNull();
  });
});

describe('BackupService second location', () => {
  let root: string;
  let away: string;
  let store: LibraryStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'trifold-backup-'));
    away = await mkdtemp(join(tmpdir(), 'trifold-away-'));
    store = await LibraryStore.open(root);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(away, { recursive: true, force: true });
  });

  const target = (folder: string | null) => {
    const reports: Parameters<BackupCopyTarget['report']>[0][] = [];
    const copy: BackupCopyTarget = { folder: () => folder, report: (r) => reports.push(r) };
    return { copy, reports };
  };

  it('copies each zip into a folder named for the Library, but not pre-restore zips', async () => {
    const { copy, reports } = target(away);
    const service = new BackupService(store, logger, { appVersion: '1.2.3', copy });
    const daily = await service.create('daily');
    await service.create('preRestore');
    const dir = join(away, COPY_SUBFOLDER, basename(root));
    expect(service.copyTarget()).toBe(dir);
    expect(await readdir(dir)).toEqual([daily!.name]);
    expect(reports).toEqual([{ ok: true, at: expect.any(String) }]);
    const file = await service.inspect(join(dir, daily!.name));
    expect(file.manifest?.appVersion).toBe('1.2.3');
  });

  it('reports a folder it cannot reach and still keeps the zip in the Library', async () => {
    const { copy, reports } = target(join(away, 'unplugged-drive'));
    const service = new BackupService(store, logger, { appVersion: '1', copy });
    const daily = await service.create('daily');
    expect(daily?.kind).toBe('daily');
    expect((await service.list()).map((b) => b.name)).toEqual([daily!.name]);
    expect(reports).toEqual([{ ok: false, error: expect.stringMatching(/can't be reached/) }]);
    // Nothing is created in place of a missing folder.
    expect(await readdir(away)).toEqual([]);
  });

  it('does nothing when copying is off', async () => {
    const { copy, reports } = target(null);
    const service = new BackupService(store, logger, { appVersion: '1', copy });
    await service.create('manual');
    expect(service.copyTarget()).toBeNull();
    expect(reports).toEqual([]);
  });
});

describe('copiesToPrune', () => {
  it('keeps keepDays of zips, then the newest of each week for 8 weeks', () => {
    const now = new Date('2026-11-07T12:00:00Z');
    const names = [
      '2026-11-07.zip',
      '2026-11-07-quit.zip',
      '2026-11-01.zip', // 6 days: kept by keepDays
      '2026-10-20.zip', // past keepDays, in the week of 19 Oct, not its newest: pruned
      '2026-10-22-quit.zip', // newest of that week: kept
      '2026-10-22.zip', // same week, older name: pruned
      '2026-09-08.zip', // 60 days: past the weekly window
      '2026-10-30-pre-restore.zip', // never subject to the copy folder's rule
      'notes.txt', // not a backup: never touched
    ];
    expect(copiesToPrune(names, 7, now).sort()).toEqual([
      '2026-09-08.zip',
      '2026-10-20.zip',
      '2026-10-22.zip',
    ]);
  });
});
