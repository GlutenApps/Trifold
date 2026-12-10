import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { ZodType } from 'zod';
import {
  defaultLibrarySettings,
  LIBRARY_SCHEMA_VERSION,
  LibrarySettings,
  migrate,
  NewerFileError,
  type FileKind,
  errorMessage,
} from '@trifold/schema';
import { copyFileAtomic, writeFileAtomic, writeJsonAtomic } from './atomicWrite';

/**
 * The Library folder (DESIGN.md §4.2): the files are the truth and this class is their only
 * writer (CLAUDE.md ground rule 2). It owns `library.json`, creates the folder layout, resolves
 * Library-relative paths without letting one escape the root, and gives every repository its
 * atomic JSON writes and its schema-checked, migrated reads. Deletes and copies in from outside go
 * through it too, so each one marks the Library changed for the backup made on closing.
 *
 * What writes inside the Library without it, on purpose: backups (the zips in `backups/` and a
 * restore, `backups.ts`), the log files in `logs/` (`log.ts`, `icons.ts`), the index database,
 * and the empty folders a new campaign starts with. Everything else comes here.
 */
/** Folders created inside every Library (DESIGN.md §4.2). */
export const LIBRARY_LAYOUT = [
  'sources',
  'homebrew',
  'art',
  'campaigns',
  'music',
  'music/playlists',
  'backups',
  'logs',
] as const;

export const LIBRARY_FILE = 'library.json';

/**
 * A Library file written by a newer Trifold, refused by `readJsonOrSetAside` and left as it is
 * (DESIGN.md §10 item 61). Its message is for the banner of the tool that asked.
 */
export class FileTooNewError extends Error {
  override name = 'FileTooNewError';
  constructor(
    readonly relative: string,
    override readonly cause: NewerFileError,
  ) {
    const name = relative.split(/[\\/]/).pop() ?? relative;
    super(
      `${name} was saved by a newer version of Trifold, so this one leaves it as it is. Update Trifold to use it.`,
    );
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * The only writer to a Library folder (CLAUDE.md ground rule 2). Lives in the main process.
 * Every write goes through the atomic writer; every read goes through the schema and migrations.
 */
export class LibraryStore {
  /** When this session last wrote to the Library (ms); null until the first write. */
  lastWriteAt: number | null = null;

  private constructor(
    readonly root: string,
    private settings: LibrarySettings,
  ) {}

  /** Opens a Library, creating the folder layout and a default `library.json` when missing. */
  static async open(root: string): Promise<LibraryStore> {
    const abs = resolve(root);
    await mkdir(abs, { recursive: true });
    await Promise.all(LIBRARY_LAYOUT.map((dir) => mkdir(join(abs, dir), { recursive: true })));

    const file = join(abs, LIBRARY_FILE);
    let settings: LibrarySettings;
    if (await exists(file)) {
      const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
      settings = LibrarySettings.parse(migrate('library', raw));
    } else {
      settings = defaultLibrarySettings();
      await writeJsonAtomic(file, settings);
    }
    return new LibraryStore(abs, settings);
  }

  get logDir(): string {
    return join(this.root, 'logs');
  }

  getSettings(): LibrarySettings {
    return this.settings;
  }

  /** Settings changes in the order they came, each starting from the one before. */
  private settingsQueue: Promise<unknown> = Promise.resolve();

  /**
   * Applies a patch to the Library's settings and writes them. Changes run one at a time: two
   * that overlapped (the console saving its layout while another setting changes) both started
   * from the old settings, and the second write dropped the first change. A function patch is
   * given the settings as they are when its turn comes, for a change that reads before it writes.
   */
  updateSettings(
    patch: Partial<LibrarySettings> | ((settings: LibrarySettings) => Partial<LibrarySettings>),
  ): Promise<LibrarySettings> {
    const run = this.settingsQueue.then(async () => {
      const next = LibrarySettings.parse({
        ...this.settings,
        ...(typeof patch === 'function' ? patch(this.settings) : patch),
        schemaVersion: LIBRARY_SCHEMA_VERSION,
      });
      await this.writeJson(LIBRARY_FILE, next);
      this.settings = next;
      return next;
    });
    // A failed write fails only its own caller; the next change still runs.
    this.settingsQueue = run.catch(() => undefined);
    return run;
  }

  /** Resolves a Library-relative path and refuses anything that escapes the root. */
  resolvePath(relative: string): string {
    const abs = resolve(this.root, relative);
    if (abs !== this.root && !abs.startsWith(this.root + sep)) {
      throw new Error(`path escapes the Library: ${relative}`);
    }
    return abs;
  }

  async readJson<T>(relative: string, schema: ZodType<T>, kind: FileKind): Promise<T> {
    const raw: unknown = JSON.parse(await readFile(this.resolvePath(relative), 'utf8'));
    return schema.parse(migrate(kind, raw));
  }

  /**
   * Reads a file its owner starts fresh without: null when there is none. A damaged one is
   * first moved aside as `<name>.unreadable-<time>`, because the owner goes on to write a new one
   * in its place and that would be the end of whatever the old one held. `warn` is told what
   * happened. One written by a newer Trifold is neither read nor moved (DESIGN.md §10 item 61):
   * this throws `FileTooNewError`, which says so in the banner of whatever asked, and the file
   * waits as it is for the newer Trifold.
   */
  async readJsonOrSetAside<T>(
    relative: string,
    schema: ZodType<T>,
    kind: FileKind,
    warn: (message: string) => void,
  ): Promise<T | null> {
    try {
      return await this.readJson(relative, schema, kind);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      if (err instanceof NewerFileError) throw new FileTooNewError(relative, err);
      const why = errorMessage(err);
      const aside = `${relative}.unreadable-${new Date().toISOString().replace(/[:.]/g, '-')}`;
      try {
        await rename(this.resolvePath(relative), this.resolvePath(aside));
        this.lastWriteAt = Date.now();
        warn(`${relative} could not be read and was kept as ${aside}: ${why}`);
      } catch (moveErr) {
        const whyNot = errorMessage(moveErr);
        warn(`${relative} could not be read (${why}) or set aside (${whyNot})`);
      }
      return null;
    }
  }

  async writeJson(relative: string, value: unknown): Promise<void> {
    await writeJsonAtomic(this.resolvePath(relative), value);
    this.lastWriteAt = Date.now();
  }

  async writeText(relative: string, text: string): Promise<void> {
    await writeFileAtomic(this.resolvePath(relative), text);
    this.lastWriteAt = Date.now();
  }

  /** Writes binary data (an image) with the same atomic write as JSON. */
  async writeBytes(relative: string, data: Uint8Array): Promise<void> {
    await writeFileAtomic(this.resolvePath(relative), data);
    this.lastWriteAt = Date.now();
  }

  /** Removes one Library file; a file already gone is not an error. */
  async removeFile(relative: string): Promise<void> {
    await rm(this.resolvePath(relative), { force: true });
    this.lastWriteAt = Date.now();
  }

  /**
   * Removes a folder inside the Library and everything in it; a folder already gone is not an
   * error. The Library folder itself is refused.
   */
  async removeDir(relative: string): Promise<void> {
    const abs = this.resolvePath(relative);
    if (abs === this.root) throw new Error(`not a folder inside the Library: ${relative}`);
    await rm(abs, { recursive: true, force: true });
    this.lastWriteAt = Date.now();
  }

  /**
   * Copies a file from anywhere on the computer to a Library path with the same atomic write,
   * creating the folders above it. The file is streamed, so a large one is never held in memory.
   */
  async importFile(absoluteSource: string, relative: string): Promise<void> {
    await copyFileAtomic(absoluteSource, this.resolvePath(relative));
    this.lastWriteAt = Date.now();
  }

  /**
   * Copies one Library file to another Library path with the same atomic write. Resolves to
   * false, writing nothing, when the source cannot be read.
   */
  async copyFile(fromRelative: string, toRelative: string): Promise<boolean> {
    let data: Buffer;
    try {
      data = await readFile(this.resolvePath(fromRelative));
    } catch {
      return false;
    }
    await writeFileAtomic(this.resolvePath(toRelative), data);
    this.lastWriteAt = Date.now();
    return true;
  }
}
