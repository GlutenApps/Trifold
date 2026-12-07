import { afterEach, describe, expect, it, vi } from 'vitest';
import { comboFromEvent, comboOf, installHotkeys, listHotkeys, registerHotkey } from './hotkeys';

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

describe('comboOf', () => {
  it('gives the combo a hotkey is registered with', () => {
    expect(comboOf('tool.dice')).toBe('Ctrl+D');
    expect(comboOf('music.previous')).toBe('Ctrl+Alt+ArrowLeft');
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
