import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, stat, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';

/**
 * The atomic file write every Library file goes through (CLAUDE.md ground rule 2): temp file,
 * fsync, rename. `writeFileAtomic` below explains the per-path locking and the Windows rename
 * retry; `writeJsonAtomic` adds the JSON formatting from DATA-FORMATS.md §5.
 */
const RENAME_ATTEMPTS = 6;
const RENAME_BACKOFF_MS = 50;

function isTransient(err: unknown): boolean {
  const code = (err as { code?: string }).code;
  return code === 'EPERM' || code === 'EBUSY' || code === 'EACCES';
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** In-process serialization per target path: two writers never race on the same file. */
const locks = new Map<string, Promise<void>>();

async function withPathLock<T>(path: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(path) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((r) => {
    release = r;
  });
  locks.set(
    path,
    previous.then(() => current),
  );
  await previous;
  try {
    return await task();
  } finally {
    release();
    if (locks.get(path) === current) locks.delete(path);
  }
}

/** A rename that waits out a file briefly held by a sync client or antivirus (see below). */
export async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to);
      return;
    } catch (err) {
      if (attempt >= RENAME_ATTEMPTS || !isTransient(err)) throw err;
      await sleep(RENAME_BACKOFF_MS * attempt);
    }
  }
}

/**
 * Write temp file → fsync → rename over the target (CLAUDE.md ground rule 2).
 * The target is either untouched or fully written; a crash mid-write leaves only a `.tmp` file.
 * Writes to the same path are serialized in-process, and the rename retries briefly because sync
 * clients (OneDrive) and antivirus can hold a freshly written file open for a moment on Windows.
 */
export async function writeFileAtomic(path: string, data: string | Uint8Array): Promise<void> {
  await writeAtomic(path, (handle) => handle.writeFile(data));
}

/**
 * Copies `source` to `path` with the same atomic write. The file is streamed, never held whole in
 * memory: a compendium XML or a map image can be tens of megabytes.
 */
export async function copyFileAtomic(source: string, path: string): Promise<void> {
  // Given a stream, the handle writes it a chunk at a time.
  await writeAtomic(path, (handle) => handle.writeFile(createReadStream(source)));
}

/** The atomic write itself; `fill` writes the temp file's contents through its handle. */
async function writeAtomic(
  path: string,
  fill: (handle: FileHandle) => Promise<void>,
): Promise<void> {
  const target = resolve(path);
  await withPathLock(target, async () => {
    await mkdir(dirname(target), { recursive: true });
    const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    try {
      const handle = await open(tmp, 'w');
      try {
        await fill(handle);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await renameWithRetry(tmp, target);
    } catch (err) {
      await unlink(tmp).catch(() => undefined);
      throw err;
    }
  });
}

/**
 * Deletes the temp files `writeFileAtomic` left beside `path` when a process ended between writing
 * one and renaming it over the target (`<name>.<pid>.<hex>.tmp`). This process's own temp files and
 * any written in the last `minAgeMs` are kept, in case another process is mid-write. Returns how
 * many were removed; nothing here throws.
 */
export async function removeStaleTemps(path: string, minAgeMs = 60_000): Promise<number> {
  const target = resolve(path);
  const prefix = `${basename(target)}.`;
  const own = `${prefix}${process.pid}.`;
  const shape = /^\d+\.[0-9a-f]+\.tmp$/;
  let names: string[];
  try {
    names = await readdir(dirname(target));
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    if (!name.startsWith(prefix) || name.startsWith(own)) continue;
    if (!shape.test(name.slice(prefix.length))) continue;
    const file = join(dirname(target), name);
    try {
      if (Date.now() - (await stat(file)).mtimeMs < minAgeMs) continue;
      await unlink(file);
      removed += 1;
    } catch {
      // Gone already or held open: try again next time.
    }
  }
  return removed;
}

/** UTF-8, 2-space indent, trailing newline (DATA-FORMATS.md §5). */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}
