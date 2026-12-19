import { createWriteStream } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { copyFile, lstat, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, posix, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { BackupFileInfo, BackupInfo, BackupManifest, InterruptedRestore } from '@trifold/api';
import {
  CAMPAIGN_SCHEMA_VERSION,
  CampaignExportOptions,
  CharacterContent,
  LIBRARY_SCHEMA_VERSION,
} from '@trifold/schema';
import { renameWithRetry } from './library/atomicWrite';
import type { LibraryStore } from './library/LibraryStore';
import { errorMessage, type Logger } from './log';
import {
  addFileLazily,
  eachEntry,
  newerThanThisApp,
  newZip,
  readStream,
  walkFiles,
  writeZipTo,
} from './zipWrite';

/** Attempts at one backup before it fails (see `createNow`). */
const ZIP_ATTEMPTS = 3;

/** Top-level Library entries that never go into a backup (DESIGN.md §4.2). */
const SKIP_TOP_LEVEL = new Set([
  'backups',
  'logs',
  'index.sqlite',
  'index.sqlite-wal',
  'index.sqlite-shm',
  'index.sqlite-journal',
]);
/**
 * A restore's working folders in the Library root (see `restoreFile`): `.restore-<id>` holds the
 * extracted backup, `.restore-old-<id>` the entries it replaced. Never Library content.
 */
const RESTORE_PREFIX = '.restore-';
const RESTORE_OLD_PREFIX = '.restore-old-';

/** Whether a top-level Library entry stays out of backups and restores. */
function skippedTopLevel(name: string): boolean {
  return SKIP_TOP_LEVEL.has(name) || name.startsWith(RESTORE_PREFIX);
}
/**
 * The Library's own folders (DESIGN.md §4.2). A restore clears them even when the zip holds
 * nothing under them: a folder that was empty when the backup was made is empty afterwards.
 * Anything else the DM keeps in the Library root is left alone unless the zip names it.
 */
const LIBRARY_FOLDERS = [
  'sources',
  'homebrew',
  'art',
  'campaigns',
  'characters',
  'joined',
  'templates',
  'music',
];
const MANIFEST = 'manifest.json';

/**
 * A restore that failed after it began changing the Library: the files are part old, part
 * backup, and whoever holds the Library open must open it again. The message names the copy of
 * the Library as it was, which restores it.
 */
export class RestoreInterrupted extends Error {
  constructor(reason: string, safety: string | null) {
    super(
      `The restore stopped part-way: ${reason}. ` +
        (safety
          ? `The Library as it was is saved as ${safety}; restore that backup to go back.`
          : 'Restore another backup to finish.'),
    );
    this.name = 'RestoreInterrupted';
  }
}
const ZIP_NAME = /^(\d{4}-\d{2}-\d{2})(-\d{6})?(-pre-restore|-quit)?\.zip$/;
/** The second location keeps one zip a week for this long beyond `keepDays` (ADR 0015). */
const WEEKLY_KEEP_DAYS = 56;
/** The folder inside the chosen copy folder that holds every Library's zips. */
export const COPY_SUBFOLDER = 'Trifold backups';

type Kind = BackupInfo['kind'];

function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

/**
 * Backup names are in UTC, date and time alike. UTC never repeats: a local clock does when the
 * computer changes time zone or daylight saving ends, and a name made twice would write one
 * backup over another. The Backups list says so beside the names.
 */
function today(at = new Date()): string {
  return at.toISOString().slice(0, 10);
}

/** `2026-12-05-203015`: the UTC date and time to the second. */
export function stamp(at = new Date()): string {
  return `${today(at)}-${at.toISOString().slice(11, 19).replace(/:/g, '')}`;
}

/** `2026-12-05-203015` back to `2026-12-05T20:30:15.000Z`; an unreadable stamp gives its date. */
function startedAt(at: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(at);
  const iso = m ? `${m[1]}T${m[2]}:${m[3]}:${m[4]}.000Z` : `${at.slice(0, 10)}T00:00:00.000Z`;
  return Number.isNaN(Date.parse(iso)) ? new Date(0).toISOString() : iso;
}

function kindOf(name: string): Kind {
  const match = ZIP_NAME.exec(name);
  if (match?.[3] === '-pre-restore') return 'preRestore';
  if (match?.[3] === '-quit') return 'quit';
  return match?.[2] ? 'manual' : 'daily';
}

function zipNameFor(kind: Kind, at = new Date()): string {
  switch (kind) {
    case 'daily':
      return `${today(at)}.zip`;
    // One on-close zip a day, replaced at each close: the day's last state.
    case 'quit':
      return `${today(at)}-quit.zip`;
    case 'manual':
      return `${stamp(at)}.zip`;
    case 'preRestore':
      return `${stamp(at)}-pre-restore.zip`;
  }
}

/** Whole days between a `YYYY-MM-DD` and today, both read as UTC dates. */
function ageInDays(date: string, now: Date): number {
  const then = Date.parse(`${date}T00:00:00Z`);
  const day = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.round((day - then) / 86_400_000);
}

/** The Monday that starts the week holding `date` (ISO weeks). */
function weekOf(date: string): string {
  const t = new Date(`${date}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

/** Sorts a day's zips in the order they are written: daily at open, manual by time, on-close last. */
function orderKey(name: string): string {
  const match = ZIP_NAME.exec(name);
  const kind = kindOf(name);
  const within = kind === 'daily' ? '0' : kind === 'quit' ? '2' : `1${match?.[2] ?? ''}`;
  return `${match?.[1] ?? ''}${within}`;
}

/**
 * Which zips in the second location to delete: anything past `keepDays` except the newest of
 * each week for `WEEKLY_KEEP_DAYS`. Pure, so the rule is tested without a clock.
 */
export function copiesToPrune(names: string[], keepDays: number, now: Date): string[] {
  const dated = names
    .map((name) => ({ name, date: ZIP_NAME.exec(name)?.[1] }))
    .filter(
      (x): x is { name: string; date: string } => !!x.date && kindOf(x.name) !== 'preRestore',
    );
  const newestOfWeek = new Map<string, string>();
  for (const { name, date } of dated) {
    const week = weekOf(date);
    const held = newestOfWeek.get(week);
    if (!held || orderKey(name) > orderKey(held)) newestOfWeek.set(week, name);
  }
  return dated
    .filter(({ name, date }) => {
      const age = ageInDays(date, now);
      if (age <= keepDays) return false;
      return !(age <= WEEKLY_KEEP_DAYS && newestOfWeek.get(weekOf(date)) === name);
    })
    .map((x) => x.name);
}

/** Reads a manifest written by any Trifold; null when it is not one. */
export function parseManifest(raw: unknown): BackupManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Partial<BackupManifest>;
  if (m.kind !== 'library' && m.kind !== 'campaign') return null;
  if (typeof m.librarySchemaVersion !== 'number' || typeof m.campaignSchemaVersion !== 'number') {
    return null;
  }
  const c = m.campaign;
  const options = CampaignExportOptions.safeParse(c?.options ?? {});
  // Player Character Content and the shared books (ADR 0086); a file from before has neither.
  const content = CharacterContent.safeParse(c?.characterContent);
  const sharedBooks = Array.isArray(c?.sharedBooks)
    ? c.sharedBooks.filter(
        (b): b is { key: string; name: string } =>
          !!b && typeof b.key === 'string' && typeof b.name === 'string',
      )
    : [];
  const campaign =
    c && typeof c.id === 'string' && typeof c.name === 'string'
      ? {
          id: c.id,
          name: c.name,
          pcs: typeof c.pcs === 'number' ? c.pcs : 0,
          options: options.success ? options.data : CampaignExportOptions.parse({}),
          ...(content.success ? { characterContent: content.data } : {}),
          ...(sharedBooks.length ? { sharedBooks } : {}),
        }
      : undefined;
  return {
    ...(campaign ? { campaign } : {}),
    kind: m.kind,
    appVersion: typeof m.appVersion === 'string' ? m.appVersion : '',
    librarySchemaVersion: m.librarySchemaVersion,
    campaignSchemaVersion: m.campaignSchemaVersion,
    createdAt: typeof m.createdAt === 'string' ? m.createdAt : '',
    counts: {
      campaigns: m.counts?.campaigns ?? 0,
      homebrew: m.counts?.homebrew ?? 0,
      sources: m.counts?.sources ?? 0,
    },
  };
}

/** Lists a zip's entry names and reads its manifest, without extracting anything. */
export async function readZipSummary(
  zipPath: string,
): Promise<{ names: string[]; manifest: unknown }> {
  const names: string[] = [];
  let manifest: unknown = null;
  await eachEntry(
    zipPath,
    async (entry, open) => {
      names.push(entry.fileName);
      if (entry.fileName !== MANIFEST) return;
      const bytes = await readStream(await open());
      try {
        manifest = JSON.parse(bytes.toString('utf8'));
      } catch {
        manifest = null;
      }
    },
    { open: 'could not open the zip', entry: 'bad manifest' },
  );
  return { names, manifest };
}

/** Where a copy goes and how it went; `BackupService` never throws over a copy. */
export interface BackupCopyTarget {
  /** The folder the DM chose, or null when copying is off. */
  folder(): string | null;
  report(result: { ok: true; at: string } | { ok: false; error: string }): void;
}

export interface BackupOptions {
  appVersion: string;
  copy?: BackupCopyTarget;
  /** How a restore moves a top-level entry; tests inject a failing one. Retries by default. */
  rename?: (from: string, to: string) => Promise<void>;
}

/**
 * Rolling zips of the Library (CLAUDE.md ground rule 6, ADR 0015): every file except the derived
 * index, the logs and earlier backups, plus a manifest. Music files live outside the Library and
 * are referenced by path, so `music/library.json` is included but no audio is. Each zip except a
 * pre-restore one is also copied to the second location when one is set. Restore replaces the
 * Library's contents with the zip's after writing a safety zip; the caller reopens the Library so
 * the index is rebuilt from the restored files.
 */
export class BackupService {
  private running: Promise<BackupInfo | null> | null = null;
  /**
   * When the last zip this session wrote (not a pre-restore one) began its walk, by the same clock
   * as `lastWriteAt`. A zip's file time comes from a coarser clock on Windows (about 15 ms), so a
   * zip written just after a save can look older than it.
   */
  private zippedAt: number | null = null;

  constructor(
    private readonly store: LibraryStore,
    private readonly logger: Logger,
    private readonly options: BackupOptions = { appVersion: '' },
  ) {}

  get dir(): string {
    return join(this.store.root, 'backups');
  }

  /** This Library's folder inside the chosen copy folder, or null when copying is off. */
  copyTarget(folder = this.options.copy?.folder() ?? null): string | null {
    return folder ? join(folder, COPY_SUBFOLDER, basename(this.store.root)) : null;
  }

  async list(): Promise<BackupInfo[]> {
    let names: string[] = [];
    try {
      names = (await readdir(this.dir)).filter((n) => ZIP_NAME.test(n));
    } catch {
      return [];
    }
    const out: BackupInfo[] = [];
    for (const name of names) {
      const info = await stat(join(this.dir, name));
      out.push({
        name,
        sizeBytes: info.size,
        createdAt: info.mtime.toISOString(),
        kind: kindOf(name),
      });
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Writes today's daily zip unless one exists, then prunes. Safe to call often. */
  async runDailyIfDue(keepDays: number): Promise<BackupInfo | null> {
    const existing = await this.list();
    const created = existing.some((b) => b.kind === 'daily' && b.name.startsWith(today()))
      ? null
      : await this.create('daily');
    await this.prune(keepDays);
    return created;
  }

  /**
   * At close: writes the day's on-close zip when this session wrote to the Library after the
   * newest backup, so the session's work leaves the computer that evening.
   */
  async runOnQuitIfChanged(keepDays: number): Promise<BackupInfo | null> {
    const changedAt = this.store.lastWriteAt;
    if (changedAt === null) return null;
    const newest = (await this.list()).find((b) => b.kind !== 'preRestore');
    if (newest && Date.parse(newest.createdAt) >= changedAt) return null;
    if (this.zippedAt !== null && this.zippedAt >= changedAt) return null;
    const created = await this.create('quit');
    await this.prune(keepDays);
    return created;
  }

  async create(kind: Kind = 'manual'): Promise<BackupInfo | null> {
    if (this.running) return this.running;
    this.running = this.createNow(kind).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /**
   * Saves go on while a backup runs, so a file can change or vanish between the listing and its
   * read. A failed attempt is thrown away and the Library walked again; only a Library that keeps
   * failing makes the backup fail.
   */
  private async createNow(kind: Kind): Promise<BackupInfo | null> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.writeZip(kind);
      } catch (err) {
        if (attempt >= ZIP_ATTEMPTS) throw err;
        this.logger.warn(`backup attempt ${attempt} failed (${errorMessage(err)}); trying again`);
      }
    }
  }

  /**
   * The name to write. A manual or pre-restore zip never replaces one already there (two in the
   * same second): it takes the next second free. The daily and on-close zips are one a day.
   */
  private async freeName(kind: Kind): Promise<string> {
    const at = new Date();
    if (kind === 'daily' || kind === 'quit') return zipNameFor(kind, at);
    for (;;) {
      const name = zipNameFor(kind, at);
      const taken = await stat(join(this.dir, name)).then(
        () => true,
        () => false,
      );
      if (!taken) return name;
      at.setUTCSeconds(at.getUTCSeconds() + 1);
    }
  }

  private async writeZip(kind: Kind): Promise<BackupInfo | null> {
    await mkdir(this.dir, { recursive: true });
    const name = await this.freeName(kind);
    const target = join(this.dir, name);
    const partial = `${target}.partial`;
    const zip = newZip();
    const startedAt = Date.now();
    const files = await this.walk(this.store.root);
    for (const file of files) addFileLazily(zip, join(this.store.root, file), file);
    zip.addBuffer(Buffer.from(JSON.stringify(await this.manifest(), null, 2)), MANIFEST);
    zip.end();
    await writeZipTo(zip, partial);
    await rename(partial, target);
    const info = await stat(target);
    this.logger.info(`backup written: ${name} (${files.length} files, ${info.size} bytes)`);
    if (kind !== 'preRestore') {
      this.zippedAt = startedAt;
      await this.copyOut(name);
    }
    return { name, sizeBytes: info.size, createdAt: info.mtime.toISOString(), kind };
  }

  private async manifest(): Promise<BackupManifest> {
    const count = async (rel: string, pick: (e: { name: string; isDir: boolean }) => boolean) => {
      try {
        const entries = await readdir(join(this.store.root, rel), { withFileTypes: true });
        return entries.filter((e) => pick({ name: e.name, isDir: e.isDirectory() })).length;
      } catch {
        return 0;
      }
    };
    return {
      kind: 'library',
      appVersion: this.options.appVersion,
      librarySchemaVersion: LIBRARY_SCHEMA_VERSION,
      campaignSchemaVersion: CAMPAIGN_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      counts: {
        campaigns: await count('campaigns', (e) => e.isDir),
        homebrew: await count('homebrew', (e) => !e.isDir && e.name.endsWith('.json')),
        sources: await count('sources', (e) => e.isDir),
      },
    };
  }

  /** Copies a finished zip to the second location and prunes there. Reports, never throws. */
  private async copyOut(name: string): Promise<void> {
    const copy = this.options.copy;
    const folder = copy?.folder() ?? null;
    const target = this.copyTarget(folder);
    if (!copy || !folder || !target) return;
    try {
      try {
        if (!(await stat(folder)).isDirectory()) throw new Error('not a folder');
      } catch {
        throw new Error(`${folder} can't be reached`);
      }
      await mkdir(target, { recursive: true });
      const partial = join(target, `${name}.partial`);
      await copyFile(join(this.dir, name), partial);
      await rename(partial, join(target, name));
      const keepDays = this.store.getSettings().backups.keepDays;
      const prunable = copiesToPrune(await readdir(target), keepDays, new Date());
      for (const old of prunable) await rm(join(target, old), { force: true });
      this.logger.info(
        `backup copied to ${target}${prunable.length ? `; pruned ${prunable.join(', ')}` : ''}`,
      );
      copy.report({ ok: true, at: new Date().toISOString() });
    } catch (err) {
      const error = errorMessage(err);
      this.logger.error(`backup copy failed: ${error}`);
      copy.report({ ok: false, error });
    }
  }

  /** Every file a backup takes from the Library at `root`, relative to it with forward slashes. */
  private walk(root: string): Promise<string[]> {
    return walkFiles(root, { skip: (rel) => !rel.includes('/') && skippedTopLevel(rel) });
  }

  /** Removes daily, manual and on-close zips older than `keepDays`; pre-restore zips are kept for 30 days. */
  async prune(keepDays: number): Promise<string[]> {
    const removed: string[] = [];
    const now = Date.now();
    for (const backup of await this.list()) {
      const limit = backup.kind === 'preRestore' ? 30 : keepDays;
      const age = (now - new Date(backup.createdAt).getTime()) / 86_400_000;
      if (age > limit) {
        await rm(join(this.dir, backup.name), { force: true });
        removed.push(backup.name);
      }
    }
    if (removed.length) this.logger.info(`pruned backups: ${removed.join(', ')}`);
    return removed;
  }

  /** Reads a zip anywhere on disk and says whether it can be restored, changing nothing. */
  async inspect(zipPath: string): Promise<BackupFileInfo> {
    const info = await stat(zipPath);
    const base = { path: zipPath, name: basename(zipPath), sizeBytes: info.size };
    let summary: { names: string[]; manifest: unknown };
    try {
      summary = await readZipSummary(zipPath);
    } catch (err) {
      return {
        ...base,
        manifest: null,
        problem: `Not a zip Trifold can read (${errorMessage(err)})`,
      };
    }
    const manifest = parseManifest(summary.manifest);
    let problem: string | null = null;
    if (manifest?.kind === 'campaign') {
      problem = 'This is a campaign export, not a Library backup';
    } else if (manifest && newerThanThisApp(manifest)) {
      problem = `Made by a newer Trifold${manifest.appVersion ? ` (${manifest.appVersion})` : ''}; update Trifold to restore it`;
    } else if (!manifest && !summary.names.includes('library.json')) {
      problem = 'Not a Trifold Library backup';
    }
    return { ...base, manifest, problem };
  }

  /** Restores a zip from the Library's backups folder. */
  async restore(name: string): Promise<{ restored: number; safety: string | null }> {
    if (!ZIP_NAME.test(name)) throw new Error('Not a backup file');
    return this.restoreFile(join(this.dir, name));
  }

  /**
   * Replaces the Library with a backup's contents, all or nothing. A safety zip is written first,
   * then the whole backup is extracted into `.restore-<id>/` in the Library root (the same
   * volume, so renames work; the root's parent may not be writable). A failed extract changes
   * nothing. Then each of the Library's own folders and every top-level entry the backup holds is
   * swapped: the current one moves into `.restore-old-<id>/`, the backup's moves into place. If a
   * move fails, every entry already swapped moves back and the Library is as it was; only a
   * failed move back is a `RestoreInterrupted`. The result is the backup's state for those
   * entries; anything else in the Library root that the backup does not name is left as it was.
   * Entries that would escape the Library are refused; `backups/` and `logs/` are never touched.
   * The caller reopens the Library afterwards, so the index is rebuilt from the restored files.
   */
  async restoreFile(zipPath: string): Promise<{ restored: number; safety: string | null }> {
    const checked = await this.inspect(zipPath);
    if (checked.problem) throw new Error(checked.problem);
    const safety = await this.create('preRestore');
    const root = resolve(this.store.root);
    const id = `${stamp()}-${randomBytes(3).toString('hex')}`;
    const staging = join(root, `${RESTORE_PREFIX}${id}`);
    const old = join(root, `${RESTORE_OLD_PREFIX}${id}`);

    let restored: number;
    let topLevel: string[];
    try {
      await mkdir(staging);
      restored = await this.extract(zipPath, staging);
      // One name per entry even where the backup spells a folder in another case: Windows and
      // macOS treat `Campaigns` and `campaigns` as the same folder.
      const byKey = new Map<string, string>();
      for (const name of [...LIBRARY_FOLDERS, ...(await readdir(staging))]) {
        if (!byKey.has(name.toLowerCase())) byKey.set(name.toLowerCase(), name);
      }
      topLevel = [...byKey.values()];
    } catch (err) {
      await this.removeQuietly(staging);
      const message = `The backup could not be unpacked, so nothing was restored and the Library is unchanged (${errorMessage(err)})`;
      this.logger.error(`restore of ${zipPath}: ${message}`);
      throw new Error(message);
    }

    const move = this.options.rename ?? renameWithRetry;
    const swapped: { name: string; outgoing: boolean; incoming: boolean }[] = [];
    try {
      await mkdir(old);
      for (const name of topLevel) {
        const step = { name, outgoing: false, incoming: false };
        swapped.push(step);
        if (await exists(join(root, name))) {
          await move(join(root, name), join(old, name));
          step.outgoing = true;
        }
        if (await exists(join(staging, name))) {
          await move(join(staging, name), join(root, name));
          step.incoming = true;
        }
      }
    } catch (err) {
      const reason = errorMessage(err);
      // Back out in reverse: what came in returns to staging, what went out returns home.
      const stuck: string[] = [];
      for (const step of [...swapped].reverse()) {
        try {
          if (step.incoming) await move(join(root, step.name), join(staging, step.name));
          if (step.outgoing) await move(join(old, step.name), join(root, step.name));
        } catch (backErr) {
          stuck.push(`${step.name} (${errorMessage(backErr)})`);
        }
      }
      if (stuck.length) {
        // The folders hold the only copies of what did not move back: keep them.
        const stopped = new RestoreInterrupted(
          `${reason}; these could not be put back: ${stuck.join(', ')}. ` +
            `What was replaced is in ${basename(old)} in the Library folder`,
          safety?.name ?? null,
        );
        this.logger.error(`restore of ${zipPath}: ${stopped.message}`);
        throw stopped;
      }
      await this.removeQuietly(staging);
      await this.removeQuietly(old);
      const message = `The restore could not finish, so the Library is unchanged (${reason})`;
      this.logger.error(`restore of ${zipPath}: ${message}`);
      throw new Error(message);
    }
    // Done. Staging goes first: it is empty now, so it goes in one step, and an old folder found
    // without it at the next open is known to be from a restore that finished.
    await this.removeQuietly(staging);
    await this.removeQuietly(old);
    this.logger.info(`restored ${restored} files from ${zipPath}`);
    return { restored, safety: safety?.name ?? null };
  }

  /**
   * At open: what a restore left behind when the app stopped during it. Staging alone is from
   * an extract that never reached the swap, and an old folder alone from a swap that finished
   * (staging is removed first); both are deleted. Staging beside its old folder means the swap
   * itself stopped part-way: the Library may be part old, part backup, and the old folder holds
   * the only copy of what it replaced. Those are kept and the log says so; Settings › Backups
   * shows them (`interruptedRestores`) until the DM deletes them. Never throws.
   */
  async tidyRestoreLeftovers(): Promise<void> {
    const { staged, olds } = await this.restoreFolders();
    for (const id of new Set([...staged, ...olds])) {
      if (staged.has(id) && olds.has(id)) {
        this.logger.warn(
          `a restore stopped part-way (${id}): the Library may be part old, part backup. ` +
            `${RESTORE_OLD_PREFIX}${id} holds what it replaced and ${RESTORE_PREFIX}${id} what had not ` +
            'yet moved in; both are kept. Restore the pre-restore zip from that time to go back, ' +
            'then delete the two folders.',
        );
        continue;
      }
      const leftover = staged.has(id) ? `${RESTORE_PREFIX}${id}` : `${RESTORE_OLD_PREFIX}${id}`;
      await this.removeQuietly(join(resolve(this.store.root), leftover));
      this.logger.info(
        `removed ${leftover}, left by a restore that ${staged.has(id) ? 'never began' : 'finished'}`,
      );
    }
  }

  /**
   * Restores that stopped part-way, oldest first: both working folders are still in the Library
   * root. Each names the pre-restore zip made just before it, the newest one whose UTC stamp is
   * not after the restore's own, which brings the Library back as it was.
   */
  async interruptedRestores(): Promise<InterruptedRestore[]> {
    const { staged, olds } = await this.restoreFolders();
    const ids = [...staged].filter((id) => olds.has(id)).sort();
    if (!ids.length) return [];
    const safeties = (await this.list())
      .filter((b) => b.kind === 'preRestore')
      .map((b) => b.name)
      .sort();
    return ids.map((id) => {
      const at = id.slice(0, 17);
      const safety = safeties.filter((name) => name.slice(0, 17) <= at).pop() ?? null;
      return {
        id,
        startedAt: startedAt(at),
        safety,
        folders: [`${RESTORE_OLD_PREFIX}${id}`, `${RESTORE_PREFIX}${id}`],
      };
    });
  }

  /**
   * Deletes a stopped restore's two working folders, once the DM has the Library as they want
   * it. They hold the only copy of what the restore replaced, so this is never automatic.
   */
  async removeInterruptedRestore(id: string): Promise<void> {
    const found = (await this.interruptedRestores()).find((r) => r.id === id);
    if (!found) return;
    for (const folder of found.folders) {
      await rm(join(resolve(this.store.root), folder), {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    }
    this.logger.info(`deleted ${found.folders.join(' and ')}, left by a restore that stopped`);
  }

  /** The ids of the restore working folders in the Library root, staging and old apart. */
  private async restoreFolders(): Promise<{ staged: Set<string>; olds: Set<string> }> {
    let names: string[];
    try {
      names = (await readdir(resolve(this.store.root))).filter((n) => n.startsWith(RESTORE_PREFIX));
    } catch {
      names = [];
    }
    return {
      staged: new Set(
        names
          .filter((n) => !n.startsWith(RESTORE_OLD_PREFIX))
          .map((n) => n.slice(RESTORE_PREFIX.length)),
      ),
      olds: new Set(
        names
          .filter((n) => n.startsWith(RESTORE_OLD_PREFIX))
          .map((n) => n.slice(RESTORE_OLD_PREFIX.length)),
      ),
    };
  }

  /** Deletes a restore's working folder; a failure only logs, since nothing depends on it. */
  private async removeQuietly(path: string): Promise<void> {
    try {
      // Sync clients and antivirus hold files for a moment on Windows; wait them out.
      await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (err) {
      this.logger.warn(`could not remove ${path}: ${errorMessage(err)}`);
    }
  }

  /** Writes every entry of a backup under `root`; resolves to how many files it wrote. */
  private async extract(zipPath: string, root: string): Promise<number> {
    let restored = 0;
    await eachEntry(
      zipPath,
      async (entry, open) => {
        const relPath = posix.normalize(entry.fileName);
        const top = relPath.split('/')[0] ?? '';
        if (
          /\/$/.test(entry.fileName) ||
          relPath === MANIFEST ||
          skippedTopLevel(top) ||
          relPath.startsWith('..') ||
          posix.isAbsolute(relPath)
        ) {
          return;
        }
        const target = resolve(root, ...relPath.split('/'));
        if (relative(root, target).startsWith('..')) {
          this.logger.warn(`backup entry refused: ${entry.fileName}`);
          return;
        }
        const stream = await open();
        await mkdir(dirname(target), { recursive: true });
        await pipeline(stream, createWriteStream(`${target}.partial`));
        await renameWithRetry(`${target}.partial`, target);
        restored += 1;
      },
      { open: 'could not open backup' },
    );
    return restored;
  }
}
