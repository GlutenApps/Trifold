import { create } from 'zustand';
import type { ReclaimMode, TableReleaseTarget, TableStatus } from '@trifold/api';
import { useCampaignStore } from './campaignStore';
import { statusRunner } from './statusRunner';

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
  /** Add or Dismiss a player's ask for a new PC from their sheet (ADR 0072). */
  answerSheet(requestId: string, accept: boolean): Promise<void>;
  /** The GM's pick for a value both a player's sheet and the card changed (ADR 0093). */
  pickSheet(noticeId: string, field: string, pick: 'sheet' | 'card'): Promise<void>;
  /** Got it on a player's changes (ADR 0093). */
  readSheetNotice(noticeId: string): Promise<void>;
  setJoinOnTv(on: boolean): void;
  receive(status: TableStatus): void;
}

/**
 * How many players wait for the DM (ADR 0043): joins to approve, new PCs asked for, and players'
 * changes not yet read (ADR 0093).
 */
export function waitingOf(status: TableStatus | null): number {
  return (
    (status?.approvals.length ?? 0) +
    (status?.sheetOffers?.length ?? 0) +
    (status?.sheetNotices?.length ?? 0)
  );
}

export function usePlayersWaiting(): number {
  return useTableStore((s) => waitingOf(s.status));
}

export const useTableStore = create<TableState>((set) => {
  const run = statusRunner<TableStatus>(set);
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
    pickSheet: (noticeId, field, pick) =>
      run(() => window.trifold.table.pickSheet(noticeId, field, pick)),
    readSheetNotice: (noticeId) => run(() => window.trifold.table.readSheetNotice(noticeId)),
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
