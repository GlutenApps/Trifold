import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { MESSAGE_PICTURE_FOLDER } from '@trifold/schema';
import type { LibraryStore } from '../library/LibraryStore';

/**
 * Pictures nothing uses (ADR 0100). A campaign's `images/` and `tokens/` keep every picture
 * Trifold copied in: scene art and its TV copy, token art, portraits, the card picture and
 * pictures in notes; `messages/pictures/` keeps the pictures of messages (ADR 0103), copied in
 * as one is added to the composer, so one never sent is named by no conversation. Replacing or removing one in the app leaves its file behind, and a
 * duplicated scene or note shares its files, so no single change can tell whether a file is
 * still wanted. When a campaign opens, `sweepUnusedMedia` removes the files nothing in it names.
 *
 * It errs toward keeping a file:
 * - Only names Trifold gives are looked at (a ULID, with `.display` for a scene's TV copy or
 *   `cover-` for the card picture), so a file the GM put in the folder by hand stays.
 * - A file written in the last day stays, so a picture just made, whose scene or card is not
 *   saved yet, is never caught between the two.
 * - Any mention counts as a use: every file in the campaign folder outside those two is read as
 *   text and searched for the path, whatever field or note holds it, so a field added later is
 *   covered without this module knowing of it.
 * - The files to look at are listed before anything is read, so a file written meanwhile is not
 *   one of them; and a file that cannot be read stops the sweep before anything is removed.
 */

export const MEDIA_FOLDERS = ['images', 'tokens', MESSAGE_PICTURE_FOLDER] as const;

/** How long a file is kept after it was last written, used or not. */
export const UNUSED_AFTER_MS = 24 * 60 * 60 * 1000;

/** The names Trifold gives the files it writes there. */
const TRIFOLD_NAME = /^(?:cover-)?[0-9A-HJKMNP-TV-Z]{26}(?:\.display)?\.[a-z0-9]{1,5}$/;

/** The longest path looked for after a mention's start; Trifold's names are far shorter. */
const MENTION_LENGTH = 80;

export interface SweepResult {
  /** Campaign-relative paths removed. */
  removed: string[];
  bytes: number;
}

/** Removes the open campaign's pictures nothing names (see above). */
export async function sweepUnusedMedia(
  store: LibraryStore,
  slug: string,
  now: number = Date.now(),
): Promise<SweepResult> {
  const campaign = `campaigns/${slug}`;
  const root = store.resolvePath(campaign);

  const candidates: Array<{ path: string; size: number }> = [];
  for (const folder of MEDIA_FOLDERS) {
    for (const name of await namesIn(join(root, folder))) {
      if (!TRIFOLD_NAME.test(name)) continue;
      const info = await stat(join(root, folder, name));
      if (!info.isFile() || now - info.mtimeMs < UNUSED_AFTER_MS) continue;
      candidates.push({ path: `${folder}/${name}`, size: info.size });
    }
  }
  if (!candidates.length) return { removed: [], bytes: 0 };

  const named = await mentions(root);
  const unused = candidates.filter((c) => !named.some((m) => m.startsWith(c.path)));
  for (const file of unused) await store.removeFile(`${campaign}/${file.path}`);
  return {
    removed: unused.map((f) => f.path),
    bytes: unused.reduce((sum, f) => sum + f.size, 0),
  };
}

/** A folder's entries; none when it is not there. */
async function namesIn(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

/**
 * Every place the campaign's own files mention a media folder, each as the text that follows,
 * for a path to be matched against its start. The media folders themselves are not read.
 */
async function mentions(root: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: string, relative: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const at = join(dir, entry.name);
      if (entry.isDirectory()) {
        const inside = relative ? `${relative}/${entry.name}` : entry.name;
        if ((MEDIA_FOLDERS as readonly string[]).includes(inside)) continue;
        await walk(at, inside);
      } else if (entry.isFile()) {
        const text = await readFile(at, 'utf8');
        for (const folder of MEDIA_FOLDERS) {
          const marker = `${folder}/`;
          for (let i = text.indexOf(marker); i >= 0; i = text.indexOf(marker, i + 1)) {
            out.push(text.slice(i, i + MENTION_LENGTH));
          }
        }
      }
    }
  };
  await walk(root, '');
  return out;
}

/** "3 unused pictures (4.2 MB)", for the log. */
export function sweptLine(result: SweepResult): string {
  const n = result.removed.length;
  const mb = (result.bytes / (1024 * 1024)).toFixed(1);
  return `${n} unused picture${n === 1 ? '' : 's'} (${mb} MB)`;
}
