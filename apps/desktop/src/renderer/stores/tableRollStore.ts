import { create } from 'zustand';
import type { TableRoll } from '@trifold/api';
import { useRollFloatStore } from './rollFloatStore';
import { useRollLogStore } from './rollLogStore';

/**
 * Table rolls (docs/PLAYER-MODE.md, "Table rolls"; ADR 0059). In a player console a roll from
 * the Dice pop-up or the strip's pool is either **Table**, asked of the GM's Trifold, which
 * makes it and shows it in every roll log at the table, or **Private**, made here and sent
 * nowhere. `send` is how a Table roll is asked for: the player console sets it while the player
 * is at the table holding a character, and it is null otherwise, when every roll is private
 * whatever the switch says. The GM's console never sets it: a GM's rolls are their own.
 */
export type TableRollMode = 'table' | 'private';

/**
 * What a roll from a sheet adds (ADR 0075): what it is for, whose initiative it is, and which
 * character it is (`as`, ADR 0091): a player holding two PCs rolls for the one whose sheet is
 * on show, and the table names the roll for it.
 */
export interface TableRollExtra {
  for?: string;
  initiative?: { creatureKind: 'pc' | 'npc' | 'summon'; creatureId: string };
  as?: { creatureKind: 'pc' | 'npc' | 'summon'; creatureId: string };
}

type TableRollSend = (expression: string, extra?: TableRollExtra) => void;

interface TableRollState {
  /** The player's choice; Table until they say otherwise. Session only. */
  mode: TableRollMode;
  send: TableRollSend | null;
  /** The GM keeps each player's rolls to them (ADR 0099): only this player's own come back. */
  rollsPrivate: boolean;
  setMode(mode: TableRollMode): void;
  setSend(send: TableRollSend | null): void;
  setRollsPrivate(rollsPrivate: boolean): void;
}

export const useTableRollStore = create<TableRollState>((set) => ({
  mode: 'table',
  send: null,
  rollsPrivate: false,
  setMode: (mode) => set({ mode }),
  setSend: (send) => set({ send }),
  setRollsPrivate: (rollsPrivate) => set({ rollsPrivate }),
}));

/** Where the next roll goes: to the table when the player chose that and can, else nowhere. */
export function tableRollSender(): TableRollSend | null {
  const { mode, send } = useTableRollStore.getState();
  return mode === 'table' ? send : null;
}

/**
 * A roll made at the table, into this console's roll log, named for who rolled, and up from the
 * Dice button as a float unless the Dice pop-up is open (ADR 0099). `mine` is a player's own,
 * which their Mine tab keeps too. The GM's console hears only players' rolls here.
 */
export function logTableRoll(roll: TableRoll, mine = false): void {
  const entry = useRollLogStore.getState().add({
    kind: 'dice',
    label: roll.label,
    expression: roll.expression,
    total: roll.total,
    faces: roll.faces,
    source: 'table',
    actor: roll.by,
    ...(roll.outcome ? { outcome: roll.outcome } : {}),
    ...(mine ? { mine: true } : {}),
    tableId: roll.id,
    ...(roll.byId ? { tableBy: roll.byId } : {}),
  });
  useRollFloatStore.getState().arrive(entry);
}
