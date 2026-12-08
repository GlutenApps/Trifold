/**
 * The palette colours the main process needs before, or without, a page that can read CSS.
 * Copies of tokens in renderer/styles/global.css (ADR 0094); palette.test.ts fails when one
 * drifts from its token.
 */

export type Theme = 'dark' | 'light';

/**
 * The dark theme's --bg, so a window shows the right colour before the renderer paints. The light
 * theme repaints on load.
 */
export const WINDOW_BG = '#14181d';

/**
 * Each theme's --bg-rail and --text-muted: the colours Windows paints its window controls in,
 * over the right end of the top bar. Windows cannot read CSS, so the overlay follows the
 * Library's theme setting instead (WindowManager.setTheme).
 */
export const TITLE_BAR_OVERLAY: Record<Theme, { color: string; symbolColor: string }> = {
  dark: { color: '#11151a', symbolColor: '#9aa3ad' },
  light: { color: '#eae6dc', symbolColor: '#5c6670' },
};

/** --tv-black: the TV window before its page paints, which is blackout. */
export const TV_BG = '#000000';
