import { isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where the app's own windows may go. The console and the player window show one page, the
 * renderer, and move between views by its hash alone; anything else that page is asked to
 * load is refused, so a stray link can never put another page in a window that holds the
 * preload bridge. Web tabs are guests with their own rules (`webTabs.ts`, ADR 0011).
 */

/** A URL without its hash, or null when it does not parse. */
function pageOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    parsed.hash = '';
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Whether `url` is the page a window was given (`appPage`), at any hash: a reload and a change
 * of route are, another file, another origin and another scheme are not.
 */
export function isAppPage(url: string, appPage: string): boolean {
  const target = pageOf(url);
  return target !== null && target === pageOf(appPage);
}

/**
 * Whether a `file:` request from the app's own windows may load: only a file inside `folder`,
 * the built renderer the page came from. A picture or link whose address names any other file,
 * a network share (`file://host/share/…`, which on Windows would open a connection to that
 * host) or an address that does not parse is refused, so stored or pasted text can never make
 * the app reach outside its own files (ground rule 1). Other schemes are not this check's.
 */
export function isAppFile(url: string, folder: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'file:') return false;
  if (parsed.hostname !== '') return false;
  let path: string;
  try {
    path = fileURLToPath(parsed);
  } catch {
    return false;
  }
  if (path.startsWith('\\\\') || path.startsWith('//')) return false;
  const rel = relative(folder, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
