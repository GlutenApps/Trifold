/**
 * The one hotkey registry (CLAUDE.md: every table-time action has a hotkey registered in one
 * hotkeys.ts). Features register on mount and unregister on unmount; `listHotkeys` feeds the
 * cheat sheet.
 */
import { isMac } from './platform';

export interface Hotkey {
  id: string;
  /** `Ctrl+Shift+B` style; see `comboFromEvent`. */
  combo: string;
  description: string;
  run(): void;
}

/**
 * Every fixed combo, by hotkey id, written once: the registration takes its combo from here and
 * a tooltip names it with `hk(comboOf(id))`, so the two never disagree.
 */
const COMBOS = {
  'presenter.blackout': 'Ctrl+Shift+B',
  'presenter.clearScene': 'Ctrl+Shift+X',
  'presenter.undo': 'Ctrl+Shift+Z',
  'player.toggle': 'Ctrl+Shift+P',
  'scene.selectPrevious': 'Ctrl+Alt+ArrowUp',
  'scene.selectNext': 'Ctrl+Alt+ArrowDown',
  'nav.campaign': 'Ctrl+J',
  'nav.compendium': 'Ctrl+K',
  'nav.encounters': 'Ctrl+G',
  'nav.search': 'Ctrl+F',
  'nav.settings': 'Ctrl+,',
  'quickNotes.open': 'Ctrl+N',
  'quickNotes.save': 'Ctrl+S',
  'timers.open': 'Ctrl+Alt+T',
  'counters.open': 'Ctrl+Alt+C',
  'messages.open': 'Ctrl+Alt+E',
  'combat.next': 'N',
  'combat.previous': 'P',
  'combat.add': 'A',
  'combat.applyDamage': 'Ctrl+Enter',
  'music.playPause': 'Ctrl+Alt+P',
  'music.next': 'Ctrl+Alt+ArrowRight',
  'music.previous': 'Ctrl+Alt+ArrowLeft',
  'music.loop': 'Ctrl+Alt+L',
  'music.panic': 'Ctrl+Alt+M',
  'tool.dice': 'Ctrl+D',
  'tool.music': 'Ctrl+M',
  'tool.tv': 'Ctrl+T',
  'tool.keys': 'Ctrl+/',
  'flyout.close': 'Escape',
  'stage.maximize': 'Ctrl+Shift+M',
  'scene.next': 'Alt+ArrowDown',
  'scene.previous': 'Alt+ArrowUp',
  'scene.parent': 'Alt+ArrowLeft',
  'scene.child': 'Alt+ArrowRight',
  'map.fog': 'F',
  'map.area': 'S',
  'map.ruler': 'R',
  'map.fog.undo': 'Ctrl+Z',
  'web.zoomIn': 'Ctrl+=',
  'web.zoomIn.plus': 'Ctrl+Shift++',
  'web.zoomOut': 'Ctrl+-',
  'web.zoomReset': 'Ctrl+0',
} as const;

export type HotkeyId = keyof typeof COMBOS;

/**
 * Hotkeys whose combo a text field or the note editor owns too: undo and redo in every field, Quote
 * in a note. While one has focus the keys are the field's, so typing never changes the TV.
 */
const NOT_WHILE_TYPING: ReadonlySet<string> = new Set<HotkeyId>([
  'presenter.undo',
  'presenter.blackout',
  'map.fog.undo',
]);

/** A hotkey that does nothing while a text field has focus (the hotkey sheet says so). */
export function notWhileTyping(id: string): boolean {
  return NOT_WHILE_TYPING.has(id);
}

/** The combo of a hotkey with a fixed one, written `Ctrl+…` (show it through `hk()`). */
export function comboOf(id: HotkeyId): string {
  return COMBOS[id];
}

/** The combo that applies the named layout at `index` (0 to 8): Ctrl+1 to Ctrl+9. */
export function layoutCombo(index: number): string {
  return `Ctrl+${index + 1}`;
}

const registry = new Map<string, Hotkey>();

export function registerHotkey(hotkey: Hotkey): () => void {
  registry.set(hotkey.id, hotkey);
  return () => {
    if (registry.get(hotkey.id) === hotkey) registry.delete(hotkey.id);
  };
}

export function listHotkeys(): Hotkey[] {
  return [...registry.values()];
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta']);

/**
 * Combos are written once, Windows-style. `Ctrl` is the primary modifier: the Control key on
 * Windows and the Command key on macOS, where Control is the rarely used extra (`Meta`), so a
 * feature registers `Ctrl+K` and gets Cmd+K on a Mac for free. `hk()` in platform.ts renders a
 * combo for display.
 */
export function comboFromEvent(e: KeyboardEvent, mac: boolean = isMac): string {
  const parts: string[] = [];
  const primary = mac ? e.metaKey : e.ctrlKey;
  const secondary = mac ? e.ctrlKey : e.metaKey;
  if (primary) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (secondary) parts.push('Meta');
  if (!MODIFIER_KEYS.has(e.key)) {
    parts.push(e.key.length === 1 ? e.key.toUpperCase() : e.key);
  }
  return parts.join('+');
}

/** A checkbox takes no text, so Escape and the other plain keys still reach the hotkeys from one
 *  (the tray chooser is a list of them, ADR 0023); Space toggles it and is no hotkey. */
export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement && target.type === 'checkbox') return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/**
 * Runs the matching hotkey. A key the focused control already handled (the note editor's redo or
 * Quote) is its own. Plain keys are ignored while typing, and so are the combos a text field owns
 * (`notWhileTyping`); other Ctrl/Alt combos fire.
 */
export function handleKeydown(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false;
  const typing = isTyping(e.target);
  const hasModifier = e.ctrlKey || e.altKey || e.metaKey;
  if (typing && !hasModifier) return false;
  const combo = comboFromEvent(e);
  // Most recently registered wins, so a page can shadow a global combo while it is mounted.
  for (const hotkey of [...registry.values()].reverse()) {
    if (hotkey.combo === combo) {
      if (typing && NOT_WHILE_TYPING.has(hotkey.id)) return false;
      e.preventDefault();
      hotkey.run();
      return true;
    }
  }
  return false;
}

export function installHotkeys(target: Window = window): () => void {
  const listener = (e: KeyboardEvent) => {
    handleKeydown(e);
  };
  target.addEventListener('keydown', listener);
  return () => target.removeEventListener('keydown', listener);
}

/**
 * Keys that act on a focused control rather than the whole console, listed here so the cheat
 * sheet shows them beside the hotkeys. The control handles them itself; nothing here runs.
 */
export interface FocusedKeys {
  /** What has to be focused, for the cheat sheet's heading. */
  on: string;
  keys: readonly { combo: string; description: string }[];
}

export const FOCUSED_KEYS: readonly FocusedKeys[] = [
  {
    on: 'On a focused counter',
    keys: [
      { combo: 'ArrowUp', description: 'Add the primary step' },
      { combo: 'ArrowDown', description: 'Take the primary step' },
      { combo: 'Shift+ArrowUp', description: 'Add the alternate step (or PageUp)' },
      { combo: 'Shift+ArrowDown', description: 'Take the alternate step (or PageDown)' },
      { combo: 'Home', description: 'Go to the minimum, when it has one' },
      { combo: 'End', description: 'Go to the maximum, when it has one' },
    ],
  },
];
