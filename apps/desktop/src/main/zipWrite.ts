import { createReadStream, createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import yazl from 'yazl';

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
    out.destroy();
    await rm(partial, { force: true });
    throw err;
  }
}
