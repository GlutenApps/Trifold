import { create } from 'zustand';
import type { ReclaimMode, TableReleaseTarget, TableStatus } from '@trifold/api';
import { errorMessage } from '@trifold/schema';
import { useCampaignStore } from './campaignStore';

/**
 * The player connector as the console sees it (ADR 0043). Main owns the server, the devices and
 * the claims; this mirrors its status from `tableStatus` events and, while it runs, keeps main
 * fed with what the table may see (`installTableSync` in `features/players/tableSync.ts`).
 */
interface TableState {
  status: TableStatus | null;
  /**
   * Show join code on TV (PLAYER-CONNECTOR.md, "Joining"): off by default, not kept across
   * restarts.
   */
  joinOnTv: boolean;
  /** A failed request from the Player devices pop-up, shown there as a banner. */
  error: string | null;
  load(): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
  release(target: TableReleaseTarget): Promise<void>;
  setReclaimMode(mode: ReclaimMode): Promise<void>;
  answer(requestId: string, accept: boolean): Promise<void>;
  give(target: { kind: 'pc' | 'npc'; id: string }, deviceId: string): Promise<void>;
  setMovementLock(
    target: 'all' | { kind: 'pc' | 'npc'; id: string },
    locked: boolean,
  ): Promise<void>;
  setSummoning(summoning: { mode: 'on' | 'approval' | 'off'; cap: number }): Promise<void>;
  /** Accept or Dismiss a player's sheet update (ADR 0071). */
  answerSheet(requestId: string, accept: boolean): Promise<void>;
  setSheetAutoAccept(on: boolean): Promise<void>;
  setJoinOnTv(on: boolean): void;
  receive(status: TableStatus): void;
}

/** How many players wait for the DM: joins to approve and sheets offered (ADR 0043). */
export function usePlayersWaiting(): number {
  return useTableStore(
    (s) => (s.status?.approvals.length ?? 0) + (s.status?.sheetOffers?.length ?? 0),
  );
}

export const useTableStore = create<TableState>((set) => {
  const run = async (task: () => Promise<TableStatus>) => {
    try {
      set({ status: await task(), error: null });
    } catch (err) {
      set({ error: errorMessage(err) });
    }
  };
  return {
    status: null,
    joinOnTv: false,
    error: null,
    load: () => run(() => window.trifold.table.status()),
    async start() {
      const id = useCampaignStore.getState().current?.campaign.id;
      if (id) await run(() => window.trifold.table.start(id));
    },
    stop: () => run(() => window.trifold.table.stop()),
    release: (target) => run(() => window.trifold.table.release(target)),
    setReclaimMode: (mode) => run(() => window.trifold.table.setReclaimMode(mode)),
    answer: (requestId, accept) => run(() => window.trifold.table.answer(requestId, accept)),
    give: (target, deviceId) => run(() => window.trifold.table.give(target, deviceId)),
    setMovementLock: (target, locked) =>
      run(() => window.trifold.table.setMovementLock(target, locked)),
    setSummoning: (summoning) => run(() => window.trifold.table.setSummoning(summoning)),
    answerSheet: (requestId, accept) =>
      run(() => window.trifold.table.answerSheet(requestId, accept)),
    setSheetAutoAccept: (on) => run(() => window.trifold.table.setSheetAutoAccept(on)),
    setJoinOnTv: (joinOnTv) => set({ joinOnTv }),
    receive: (status) => set({ status }),
  };
});

/** Whether the server is serving the open campaign. */
/** The device that holds a PC or NPC, if any does. */
export const holderOf = (status: TableStatus | null, kind: 'pc' | 'npc', id: string) =>
  status?.devices.find((d) => d.claims.some((c) => c.kind === kind && c.id === id));

export const tableOn = (status: TableStatus | null, campaignId: string | undefined): boolean =>
  status?.state === 'on' && !!campaignId && status.campaignId === campaignId;
