import { create } from 'zustand';
import type { RollLogEntry } from './rollLogStore';
import { useShellStore } from './shellStore';

/**
 * Table rolls as they happen (ADR 0099): each rises from the strip's Dice button as a float,
 * stays `FLOAT_MS` and fades, and the roll log's Table tab keeps it. One float per roller, by
 * who the table says rolled (the character's name from an older table): a new roll replaces that roller's float where it stands and starts its
 * time again, counting the rolls it covered (`more`). A new roller's float joins at the bottom,
 * by the button, and at most `MAX_FLOATS` show; past that the oldest goes without a fade.
 *
 * This store also keeps which tab the Dice pop-up's roll log shows, the roll a float's click
 * asked to see, and how many table rolls came while the pop-up showed Mine.
 */

export const FLOAT_MS = 8000;
/** The last part of a float's time, when it fades out. */
export const FADE_MS = 600;
export const MAX_FLOATS = 6;

export type RollLogTab = 'mine' | 'table';

export interface RollFloat {
  /** Who rolled, one float each: the table's `pc:<id>`, or the name from an older table. */
  key: string;
  /** Who rolled, by name, as the float shows it. */
  by: string;
  /** The roll's entry in the roll log, for the Table tab to show. */
  entryId: string;
  label: string;
  total: number;
  outcome?: 'crit' | 'fumble';
  /** Earlier rolls this float replaced while they still showed. */
  more: number;
  /** Time left before it is gone, in ms; it fades through the last `FADE_MS`. */
  left: number;
  /** Counts the rolls shown in this place, so a replacement rises afresh. */
  n: number;
}

interface RollFloatState {
  floats: RollFloat[];
  /** The roll log's tab in the Dice pop-up; session only. */
  logTab: RollLogTab;
  /** A roll a float's click asked to see, highlighted in the Table tab. */
  highlight: string | null;
  /** Table rolls that came while the pop-up showed Mine, for the Table tab's count. */
  unseen: number;
  /** A table roll arrived: a float when the Dice pop-up is shut, else counted if out of view. */
  arrive(entry: RollLogEntry): void;
  /** Time passed; `held` are the rollers whose floats the pointer is on, which wait. */
  tick(ms: number, held: ReadonlySet<string>): void;
  clear(): void;
  setLogTab(tab: RollLogTab): void;
  /** A float was clicked: the pop-up opens on the Table tab with that roll picked out. */
  showInLog(entryId: string): void;
  setHighlight(entryId: string | null): void;
}

export const useRollFloatStore = create<RollFloatState>((set, get) => ({
  floats: [],
  logTab: 'mine',
  highlight: null,
  unseen: 0,
  arrive(entry) {
    if (useShellStore.getState().pop === 'dice') {
      // A player's own roll is in view in Mine already; only others' wait unseen on Table.
      if (get().logTab !== 'table' && !entry.mine) set({ unseen: get().unseen + 1 });
      return;
    }
    const by = entry.actor ?? '';
    const key = entry.tableBy ?? by;
    const floats = get().floats;
    const at = floats.findIndex((f) => f.key === key);
    const next: RollFloat = {
      key,
      by,
      entryId: entry.id,
      label: entry.label,
      total: entry.total,
      ...(entry.outcome ? { outcome: entry.outcome } : {}),
      more: at >= 0 ? floats[at]!.more + 1 : 0,
      left: FLOAT_MS,
      n: at >= 0 ? floats[at]!.n + 1 : 0,
    };
    if (at >= 0) {
      set({ floats: floats.map((f, i) => (i === at ? next : f)) });
      return;
    }
    // Over the ceiling, the float closest to going goes now.
    let kept = floats;
    if (kept.length >= MAX_FLOATS) {
      const soonest = kept.reduce((a, b) => (b.left < a.left ? b : a));
      kept = kept.filter((f) => f !== soonest);
    }
    set({ floats: [...kept, next] });
  },
  tick(ms, held) {
    const floats = get().floats;
    if (!floats.length) return;
    const next = floats
      .map((f) => (held.has(f.key) ? { ...f, left: Math.max(f.left, FADE_MS + 1) } : f))
      .map((f) => (held.has(f.key) ? f : { ...f, left: f.left - ms }))
      .filter((f) => f.left > 0);
    set({ floats: next });
  },
  clear() {
    if (get().floats.length) set({ floats: [] });
  },
  setLogTab(tab) {
    set({ logTab: tab, highlight: null, ...(tab === 'table' ? { unseen: 0 } : {}) });
  },
  showInLog(entryId) {
    set({ floats: [], logTab: 'table', highlight: entryId, unseen: 0 });
    useShellStore.getState().openPop('dice');
  },
  setHighlight(entryId) {
    set({ highlight: entryId });
  },
}));
