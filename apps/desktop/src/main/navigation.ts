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
