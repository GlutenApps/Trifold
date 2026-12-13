import { create } from 'zustand';

/**
 * Concentration at a table (ADR 0083), by the player's character id: damage the table
 * recorded while the character concentrated leaves the Constitution save's DC here until it is
 * rolled, and 0 HP leaves the spell that ended, to say so. The connection writes it whichever tab
 * is open; the character's sheet shows it when it is drawn, while it still concentrates on the
 * spell the DC is for.
 */
export interface ConcentrationCall {
  dc?: number;
  /** The spell the DC is for: a sheet concentrating on another one drops the call. */
  for?: string;
  ended?: string;
  at: number;
}

interface ConcentrationCallState {
  calls: Record<string, ConcentrationCall>;
  call(characterId: string, call: Omit<ConcentrationCall, 'at'>): void;
  clear(characterId: string): void;
}

export const useConcentrationCalls = create<ConcentrationCallState>((set) => ({
  calls: {},
  call: (characterId, call) =>
    set((s) => ({ calls: { ...s.calls, [characterId]: { ...call, at: Date.now() } } })),
  clear: (characterId) =>
    set((s) => {
      if (!s.calls[characterId]) return s;
      const { [characterId]: _gone, ...rest } = s.calls;
      return { calls: rest };
    }),
}));
