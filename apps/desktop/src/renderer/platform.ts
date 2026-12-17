/**
 * The one place the renderer asks which OS it is on (ADR 0006). Everything else is identical on
 * Windows and macOS; the differences are the primary modifier key, how a combo is written, and
 * where the window controls sit.
 */
export const isMac: boolean =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform);

/** Marks `<html data-platform="mac|win">` so CSS can leave room for the window controls. */
export function applyPlatformClass(doc: Document = document): void {
  doc.documentElement.dataset['platform'] = isMac ? 'mac' : 'win';
}

/**
 * The keys a combo names by where they sit (ADR 0106): a combo is matched by the key's position
 * (`KeyboardEvent.code`), named as on a US keyboard. A letter is `KeyX`, a digit `DigitN`.
 */
const CODE_NAMES: Record<string, string> = {
  Slash: '/',
  Equal: '=',
  Minus: '-',
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Backquote: '`',
};

/** The name a combo gives the key at `code`, or null for a key matched by what it is (Enter). */
export function keyNameOfCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return CODE_NAMES[code] ?? null;
}

/** The position of the key a combo names, the other way from `keyNameOfCode`. */
function codeOfKeyName(name: string): string | null {
  if (/^[A-Z]$/.test(name)) return `Key${name}`;
  if (/^[0-9]$/.test(name)) return `Digit${name}`;
  return Object.entries(CODE_NAMES).find(([, n]) => n === name)?.[0] ?? null;
}

/** What each key position is labelled on this keyboard, once read; absent, the US names show. */
let keycaps: ReadonlyMap<string, string> | null = null;

/**
 * Reads the keyboard's layout, so a combo shows the label on the key it is pressed with (an
 * AZERTY keyboard's Ctrl+Z is the key labelled W). Chromium offers it; elsewhere, or if it is
 * slow, the US names stay. Called before the first render, and again when the window regains
 * focus, as the layout may have been switched.
 */
export async function loadKeycaps(waitMs = 300): Promise<void> {
  const keyboard = (
    globalThis.navigator as
      { keyboard?: { getLayoutMap?: () => Promise<ReadonlyMap<string, string>> } } | undefined
  )?.keyboard;
  if (!keyboard?.getLayoutMap) return;
  try {
    const map = await Promise.race([
      keyboard.getLayoutMap(),
      new Promise<null>((done) => setTimeout(() => done(null), waitMs)),
    ]);
    if (map) keycaps = map;
  } catch {
    // Not allowed here: the US names stay.
  }
}

/** For tests: the labels a keyboard gives each position. */
export function setKeycapsForTest(map: ReadonlyMap<string, string> | null): void {
  keycaps = map;
}

/** The label on this keyboard's key that a combo's key name is pressed with. */
function keycap(name: string): string {
  const code = keycaps && codeOfKeyName(name);
  const label = code ? keycaps?.get(code) : undefined;
  return label ? label.toUpperCase() : name;
}

const MAC_KEYS: Record<string, string> = {
  Ctrl: '⌘',
  Alt: '⌥',
  Shift: '⇧',
  Meta: '⌃',
  Enter: '↩',
  Escape: 'Esc',
  // The Mac's delete key sends Backspace; forward delete is fn+delete.
  Backspace: '⌫',
  Delete: '⌦',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
};

const WIN_KEYS: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Meta: 'Win',
};

/**
 * A registered combo (`Ctrl+Alt+ArrowRight`) as the user should read it: `Ctrl+Alt+Right` on
 * Windows, `⌘⌥→` on macOS, where "Ctrl" in a combo means the Command key (see `comboFromEvent`).
 */
export function hk(combo: string): string {
  // `Ctrl++` splits to an empty last part: the key is `+`.
  const parts = combo
    .split('+')
    .map((p, i, all) => (p === '' && i === all.length - 1 ? '+' : p))
    .filter((p) => p !== '')
    .map((p, i, all) => (i === all.length - 1 ? keycap(p) : p));
  if (isMac) return parts.map((p) => MAC_KEYS[p] ?? p).join('');
  return parts.map((p) => WIN_KEYS[p] ?? p).join('+');
}
