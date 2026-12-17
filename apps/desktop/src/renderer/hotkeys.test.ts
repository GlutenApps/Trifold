import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  comboFromEvent,
  comboOf,
  installHotkeys,
  listHotkeys,
  notWhileTyping,
  registerHotkey,
} from './hotkeys';

const cleanups: Array<() => void> = [];

afterEach(() => {
  cleanups.splice(0).forEach((off) => off());
});

describe('comboFromEvent', () => {
  it('orders modifiers and upper-cases single keys', () => {
    expect(
      comboFromEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, shiftKey: true })),
    ).toBe('Ctrl+Shift+B');
    expect(comboFromEvent(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe('Escape');
    expect(comboFromEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }))).toBe(
      'Shift',
    );
  });
});

describe('comboFromEvent by where the key sits (ADR 0106)', () => {
  it('names the key by its place, whatever the layout types there', () => {
    // An AZERTY keyboard types 'w' at the place of a US Z: Ctrl+Z is that key.
    expect(
      comboFromEvent(
        new KeyboardEvent('keydown', { key: 'w', code: 'KeyZ', ctrlKey: true }),
        false,
      ),
    ).toBe('Ctrl+Z');
    // A German keyboard types '-' where the US slash is: the key sheet's Ctrl+/ is that key.
    expect(
      comboFromEvent(
        new KeyboardEvent('keydown', { key: '-', code: 'Slash', ctrlKey: true }),
        false,
      ),
    ).toBe('Ctrl+/');
    // Shift does not change the key: Ctrl+Shift+= whether it types '=' or '+'.
    expect(
      comboFromEvent(
        new KeyboardEvent('keydown', { key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }),
        false,
      ),
    ).toBe('Ctrl+Shift+=');
    // A key with no place in the table goes by what it is.
    expect(
      comboFromEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'NumpadEnter' })),
    ).toBe('Enter');
  });
});

describe('comboOf', () => {
  it('gives the combo a hotkey is registered with', () => {
    expect(comboOf('tool.dice')).toBe('Ctrl+D');
    expect(comboOf('music.panic')).toBe('Ctrl+Alt+M');
    expect(comboOf('combat.next')).toBe('N');
  });
});

describe('registry', () => {
  it('runs a registered hotkey and unregisters cleanly', () => {
    const run = vi.fn();
    cleanups.push(installHotkeys());
    const off = registerHotkey({ id: 'test', combo: 'Ctrl+Shift+B', description: 'test', run });
    expect(listHotkeys().map((h) => h.id)).toContain('test');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, shiftKey: true }));
    expect(run).toHaveBeenCalledTimes(1);

    off();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, shiftKey: true }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('ignores plain keys while typing but lets Ctrl combos through', () => {
    const plain = vi.fn();
    const combo = vi.fn();
    cleanups.push(installHotkeys());
    cleanups.push(registerHotkey({ id: 'plain', combo: 'N', description: 'next', run: plain }));
    cleanups.push(
      registerHotkey({ id: 'combo', combo: 'Ctrl+K', description: 'search', run: combo }),
    );

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    input.remove();

    expect(plain).not.toHaveBeenCalled();
    expect(combo).toHaveBeenCalledTimes(1);
  });

  it('lets plain keys through from a checkbox, which takes no text', () => {
    const close = vi.fn();
    cleanups.push(installHotkeys());
    cleanups.push(
      registerHotkey({ id: 'close', combo: 'Escape', description: 'close', run: close }),
    );

    const box = document.createElement('input');
    box.type = 'checkbox';
    document.body.appendChild(box);
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    box.remove();

    expect(close).toHaveBeenCalledTimes(1);
  });

  it('leaves a key the focused editor handled, and the TV’s undo to a text field', () => {
    const undo = vi.fn();
    const blackout = vi.fn();
    cleanups.push(installHotkeys());
    cleanups.push(
      registerHotkey({
        id: 'presenter.undo',
        combo: comboOf('presenter.undo'),
        description: 'undo',
        run: undo,
      }),
      registerHotkey({
        id: 'presenter.blackout',
        combo: comboOf('presenter.blackout'),
        description: 'blackout',
        run: blackout,
      }),
    );
    const input = document.createElement('input');
    document.body.appendChild(input);
    // Redo in a text field: the browser’s own, not prevented.
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Z', ctrlKey: true, shiftKey: true, bubbles: true }),
    );
    expect(undo).not.toHaveBeenCalled();
    input.remove();
    // Quote in the note editor: handled there (prevented) before it reaches the window.
    const editor = document.createElement('div');
    editor.contentEditable = 'true';
    document.body.appendChild(editor);
    const quote = new KeyboardEvent('keydown', {
      key: 'B',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    quote.preventDefault();
    editor.dispatchEvent(quote);
    expect(blackout).not.toHaveBeenCalled();
    editor.remove();
    // Away from a text field both still work.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Z', ctrlKey: true, shiftKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'B', ctrlKey: true, shiftKey: true }));
    expect(undo).toHaveBeenCalledTimes(1);
    expect(blackout).toHaveBeenCalledTimes(1);
    expect(notWhileTyping('presenter.undo')).toBe(true);
    expect(notWhileTyping('nav.compendium')).toBe(false);
  });
});

describe('comboFromEvent on macOS', () => {
  it('reads the Command key as the primary modifier and Control as the extra one', () => {
    const cmd = new KeyboardEvent('keydown', { key: 'k', metaKey: true });
    expect(comboFromEvent(cmd, true)).toBe('Ctrl+K');
    expect(comboFromEvent(cmd, false)).toBe('Meta+K');
    const ctrl = new KeyboardEvent('keydown', { key: 'k', ctrlKey: true });
    expect(comboFromEvent(ctrl, true)).toBe('Meta+K');
    expect(comboFromEvent(ctrl, false)).toBe('Ctrl+K');
  });
});
