import { afterEach, describe, expect, it } from 'vitest';
import { installHotkeys, listHotkeys, layoutCombo } from '../../hotkeys';
import { useShellStore } from '../../stores/shellStore';
import { registerGlobalHotkeys } from './globalHotkeys';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((off) => off()));

const press = (key: string) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true }));

describe('registerGlobalHotkeys', () => {
  it('takes the layout combos from the registry', () => {
    cleanups.push(registerGlobalHotkeys());
    const layouts = listHotkeys().filter((h) => h.id.startsWith('layout.'));
    expect(layouts.map((h) => h.combo)).toEqual(
      Array.from({ length: 9 }, (_, i) => layoutCombo(i)),
    );
  });

  it('opens the hotkey sheet in the GM’s console but not in a player’s, which hides its button', () => {
    cleanups.push(installHotkeys(), registerGlobalHotkeys());
    useShellStore.setState({ space: 'console', role: 'gm', pop: null });
    press('/');
    expect(useShellStore.getState().pop).toBe('hotkeys');

    useShellStore.setState({ space: 'console', role: 'player', pop: null });
    press('/');
    expect(useShellStore.getState().pop).toBeNull();
  });
});
