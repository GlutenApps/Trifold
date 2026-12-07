import { describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';
import { useShellStore } from './shellStore';
import { summonable, type Summonable } from './summonable';

describe('summonable', () => {
  it('opens the tool and asks for the focus, until the tool takes it', () => {
    const showTool = vi.spyOn(useShellStore.getState(), 'showTool').mockImplementation(() => {});
    const before = vi.fn();
    const store = create<Summonable>((set) => summonable(set, 'timers', before));
    expect(store.getState().pendingFocus).toBe(false);
    store.getState().summon();
    expect(before).toHaveBeenCalledTimes(1);
    expect(showTool).toHaveBeenCalledWith('timers');
    expect(store.getState().pendingFocus).toBe(true);
    store.getState().focusTaken();
    expect(store.getState().pendingFocus).toBe(false);
    showTool.mockRestore();
  });
});
