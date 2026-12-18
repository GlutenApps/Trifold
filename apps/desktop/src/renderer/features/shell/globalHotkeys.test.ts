import { afterEach, describe, expect, it } from 'vitest';
import { installHotkeys } from '../../hotkeys';
import { useShellStore } from '../../stores/shellStore';
import { registerGlobalHotkeys } from './globalHotkeys';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((off) => off()));

const press = (key: string) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true }));

describe('registerGlobalHotkeys', () => {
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
