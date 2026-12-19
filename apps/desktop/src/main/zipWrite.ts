import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';
import type { BackupManifest } from '@trifold/api';
import { CAMPAIGN_SCHEMA_VERSION, LIBRARY_SCHEMA_VERSION } from '@trifold/schema';

/**
 * Zips both ways: writing (`newZip`, `addFileLazily`, `writeZipTo`) and reading (`eachEntry`),
 * with the walk that lists what goes in (`walkFiles`) and the check every reader makes of a
 * manifest (`newerThanThisApp`).
 */

/** The first error each zip reported, kept from the moment the zip was made. */
const early = new WeakMap<yazl.ZipFile, Error>();

/**
 * A zip that hears its own errors from the start. A lazily added file is read as soon as yazl
 * pumps it, which can be before `writeZipTo` is called (while a manifest is still being built);
 * a read failing in that gap had no listener and became an uncaught exception. The first such
 * error is kept and `writeZipTo` rejects with it.
 */
export function newZip(): yazl.ZipFile {
  const zip = new yazl.ZipFile();
  zip.on('error', (err: Error) => {
    if (!early.has(zip)) early.set(zip, err);
  });
  return zip;
}

/**
 * Adds a file that is opened only when its turn comes and whose bytes are counted as they are
 * read. yazl's `addFile` sizes the file up front and fails when a save lands before the read;
 * Library writes are atomic renames, so a file read late is still one complete version.
 */
export function addFileLazily(zip: yazl.ZipFile, path: string, name: string): void {
  zip.addReadStreamLazy(name, (done) => {
    const stream = createReadStream(path);
    stream.on('error', (err) => zip.emit('error', err));
    done(null, stream);
  });
}

/**
 * Writes an ended zip, made with `newZip`, to `partial`. yazl reports a bad entry as an 'error' event on the zip, not on
 * its output stream; unheard, that event is an uncaught exception, which in the main process is a
 * modal error box. Here it rejects instead, and the partial file is removed.
 */
export async function writeZipTo(zip: yazl.ZipFile, partial: string): Promise<void> {
  const failed = new Promise<never>((_, reject) => {
    const before = early.get(zip);
    if (before) reject(before);
    zip.on('error', reject);
  });
  failed.catch(() => undefined);
  const out = createWriteStream(partial);
  try {
    await Promise.race([pipeline(zip.outputStream, out), failed]);
  } catch (err) {
    zip.outputStream.unpipe(out);
    // The file may not be open yet: destroyed before then, the stream still opens it, then
    // closes it. Removed only once closed, or it would be made again after it was removed.
    await new Promise<void>((done) => {
      if (out.closed) return done();
      out.once('close', () => done());
      out.destroy();
    });
    await rm(partial, { force: true });
    throw err;
  }
}

/**
 * Visits a zip's entries in order, one at a time: the next entry is read when `visit` returns
 * (or the promise it returns resolves). `open` gives the entry's bytes as a stream. A visit that
 * throws, or an error in the zip, closes it and rejects. `messages` are the errors given when yauzl
 * fails without saying why: `open` for the zip, `entry` for an entry's stream.
 */
export function eachEntry(
  zipPath: string,
  visit: (entry: yauzl.Entry, open: () => Promise<Readable>) => void | Promise<void>,
  messages: { open?: string; entry?: string } = {},
): Promise<void> {
  return new Promise((done, fail) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile)
        return fail(err ?? new Error(messages.open ?? 'could not open the file'));
      let stopped = false;
      const stop = (reason: unknown): void => {
        if (stopped) return;
        stopped = true;
        zipfile.close();
        fail(reason);
      };
      zipfile.on('error', stop);
      zipfile.on('end', () => {
        if (!stopped) done();
      });
      zipfile.on('entry', (entry: yauzl.Entry) => {
        const open = (): Promise<Readable> =>
          new Promise((opened, refused) =>
            zipfile.openReadStream(entry, (streamErr, stream) => {
              if (streamErr || !stream)
                refused(streamErr ?? new Error(messages.entry ?? 'bad entry'));
              else opened(stream);
            }),
          );
        Promise.resolve()
          .then(() => visit(entry, open))
          .then(() => {
            if (!stopped) zipfile.readEntry();
          }, stop);
      });
      zipfile.readEntry();
    });
  });
}

/** A stream's bytes, all of them. */
export function readStream(stream: Readable): Promise<Buffer> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    stream.on('data', (c: Buffer) => chunks.push(c));
    stream.on('error', fail);
    stream.on('end', () => done(Buffer.concat(chunks)));
  });
}

/**
 * Every file under `root`, relative to it with forward slashes, depth first in the order the
 * folders list them. Temp files (`.tmp`, `.partial`) are never listed, nor an entry `skip` refuses
 * (given its relative path). A folder that cannot be read throws, or with `quiet` is passed over.
 */
export async function walkFiles(
  root: string,
  options: { skip?: (rel: string) => boolean; quiet?: boolean } = {},
): Promise<string[]> {
  const out: string[] = [];
  const visit = async (dir: string, prefix: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (options.quiet) return;
      throw err;
    }
    for (const e of entries) {
      if (e.name.endsWith('.tmp') || e.name.endsWith('.partial')) continue;
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (options.skip?.(rel)) continue;
      if (e.isDirectory()) await visit(join(dir, e.name), rel);
      else if (e.isFile()) out.push(rel);
    }
  };
  await visit(root, '');
  return out;
}

/** Whether a backup or export was made by a newer Trifold, with files this one cannot read. */
export function newerThanThisApp(
  manifest: Pick<BackupManifest, 'librarySchemaVersion' | 'campaignSchemaVersion'>,
): boolean {
  return (
    manifest.librarySchemaVersion > LIBRARY_SCHEMA_VERSION ||
    manifest.campaignSchemaVersion > CAMPAIGN_SCHEMA_VERSION
  );
}
