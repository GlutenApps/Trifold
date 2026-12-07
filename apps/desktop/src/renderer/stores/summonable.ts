import type { ToolKind } from './shellLayout';
import { useShellStore } from './shellStore';

/**
 * A dock tool a hotkey can summon: `summon` opens it (in the dock or as a flyout) and sets
 * `pendingFocus`, which the tool clears with `focusTaken` once it has moved the focus.
 */
export interface Summonable {
  /** Set by `summon`: the tool takes the focus once it is on screen. */
  pendingFocus: boolean;
  /** Opens the tool, in the dock or as a flyout, and asks it to take the focus. */
  summon(): void;
  /** The tool took the focus request. */
  focusTaken(): void;
}

/** The summonable part of a tool's store; `before` runs first on each summon. */
export function summonable(
  set: (patch: Pick<Summonable, 'pendingFocus'>) => void,
  tool: ToolKind,
  before?: () => void,
): Summonable {
  return {
    pendingFocus: false,
    summon() {
      before?.();
      useShellStore.getState().showTool(tool);
      set({ pendingFocus: true });
    },
    focusTaken: () => set({ pendingFocus: false }),
  };
}
