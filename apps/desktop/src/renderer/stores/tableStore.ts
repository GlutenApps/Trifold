import { create } from 'zustand';
import {
  mediaUrl,
  type ReclaimMode,
  type TableReleaseTarget,
  type TableSnapshot,
  type TableStatus,
} from '@trifold/api';
import { errorMessage } from '@trifold/schema';
import { applyTableIntent } from '../features/players/applyIntent';
import { applyTableSheet, applyTableSheetShare } from '../features/players/sheetOffer';
import { fogMapJpeg } from '../features/players/fogImage';
import { handleSummonEvent, installSummonUpkeep } from '../features/players/summons';
import { tableSnapshotFrom } from '../features/players/snapshot';
import { tokenArtUrl } from '../features/presenter/tokenArt';
import { useArtStore } from './artStore';
import { useCampaignStore } from './campaignStore';
import { logTableRoll } from './tableRollStore';
import { useCombatStore } from './combatStore';
import { usePresenterStore } from './presenterStore';
import { useSceneStore } from './sceneStore';
import { activeFog, isRevealed } from '@trifold/rules';
import { DEFAULT_GRID } from '../features/presenter/mapMath';
import { cellCentre, squaresBetween } from '../features/presenter/ruler';

/**
 * The player connector as the console sees it (ADR 0043). Main owns the server, the devices and
 * the claims; this mirrors its status from `tableStatus` events and, while it runs, keeps main
 * fed with what the table may see (`installTableSync`).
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

/** The longest pause between tries at a map image that keeps failing to draw. */
const MAP_RETRY_MAX_MS = 5000;

/**
 * While the server runs for the open campaign: pushes a table snapshot whenever the live scene,
 * the fight, the party, the NPCs or creature art change (once per frame at most), draws the
 * fogged map image once per fog change, and keeps the TV's join code in step. Closing or
 * switching the campaign stops the server. Returns the unsubscribe.
 */
export function installTableSync(): () => void {
  /** A push is asked for and has not run yet. */
  let pending = false;
  let fallback: number | null = null;
  /** Failed map image draws in a row, for the retry's back-off. */
  let imageFailures = 0;
  let lastSnapshot = '';
  let lastImageKey = '';
  let wasOn = false;

  const push = () => {
    const { status } = useTableStore.getState();
    const current = useCampaignStore.getState().current;
    if (!current || !tableOn(status, current.campaign.id)) return;
    const presenter = usePresenterStore.getState();
    const liveScene = presenter.liveSource?.scene ?? null;
    const slug = current.campaign.slug;
    const snapshot: TableSnapshot = tableSnapshotFrom({
      campaign: {
        id: current.campaign.id,
        name: current.campaign.name,
        tokenStyle: current.campaign.settings.tokenStyle,
        summonable: current.campaign.settings.summonable,
        shared: current.campaign.settings.shared,
        rules: {
          preferredEdition: current.campaign.preferredEdition === '2014' ? '2014' : '2024',
          allowLegacy: current.campaign.allowLegacy,
          ...(current.campaign.settings.characterContent
            ? { characterContent: current.campaign.settings.characterContent }
            : {}),
        },
      },
      pcs: current.pcs,
      npcs: current.npcs,
      presenter: presenter.state,
      liveScene,
      combat: useCombatStore.getState().state,
      artFor: (t) => tokenArtUrl(t, slug),
      portraitUrl: (path) => mediaUrl(slug, path),
      // Players' drags in progress show to the other phones too.
      moving: presenter.moving,
      held: new Set(status!.devices.flatMap((d) => d.claims.map((c) => `${c.kind}:${c.id}`))),
    });
    const text = JSON.stringify(snapshot);
    if (text !== lastSnapshot) {
      lastSnapshot = text;
      void window.trifold.table.push(snapshot);
    }
    const scene = snapshot.scene;
    const image = liveScene?.image;
    if (scene && image) {
      const key = `${scene.id}|${scene.imageKey}`;
      if (key !== lastImageKey) {
        lastImageKey = key;
        void fogMapJpeg(
          mediaUrl(slug, image.displayPath),
          scene.width,
          scene.height,
          scene.fog?.shapes ?? null,
        )
          .then((jpeg) => {
            imageFailures = 0;
            if (lastImageKey === key) {
              void window.trifold.table.setMapImage(scene.id, scene.imageKey, jpeg);
            }
          })
          .catch((err: unknown) => {
            // Phones keep the backdrop meanwhile. The key is left unset so the next push draws
            // it again, and a push is asked for after a pause, so a draw that failed (a picture
            // slow to load, a file a sync program holds) does not wait for some other change to
            // come along. It keeps asking, less often, for as long as the scene is shown: giving
            // up after a few tries left phones without the map until the GM changed something.
            if (lastImageKey === key) lastImageKey = '';
            imageFailures += 1;
            const attempt = imageFailures;
            window.setTimeout(schedule, Math.min(MAP_RETRY_MAX_MS, 1000 * attempt));
            // The log is told after the retry is set, and its failure never stops one. It hears
            // of the first few failures and then of one in ten, not of every try.
            if (attempt > 3 && attempt % 10 !== 0) return;
            void Promise.resolve()
              .then(() =>
                window.trifold.app.reportError(
                  'table map image',
                  `${errorMessage(err)} (attempt ${attempt})`,
                ),
              )
              .catch(() => undefined);
          });
      }
    }
  };

  /**
   * Pushes at most once a frame. A console that is covered or minimized does not paint, so its
   * frames stop; a timer runs the push then, so phones still get the table while the GM looks
   * at another window.
   */
  const schedule = () => {
    if (pending) return;
    pending = true;
    const run = () => {
      if (!pending) return;
      pending = false;
      if (fallback !== null) window.clearTimeout(fallback);
      fallback = null;
      push();
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    fallback = window.setTimeout(run, 100);
  };

  const syncJoinCode = () => {
    const { status, joinOnTv } = useTableStore.getState();
    const on = tableOn(status, useCampaignStore.getState().current?.campaign.id);
    const url = status?.urls[0];
    usePresenterStore
      .getState()
      .setJoinCode(on && joinOnTv && url ? { url, localUrl: status.localUrl } : null);
  };

  const onTable = () => {
    const { status } = useTableStore.getState();
    const on = tableOn(status, useCampaignStore.getState().current?.campaign.id);
    if (on && !wasOn) {
      // A fresh start: main holds nothing yet.
      lastSnapshot = '';
      lastImageKey = '';
    }
    wasOn = on;
    if (on) schedule();
    syncJoinCode();
  };

  const offs = [
    window.trifold.on('tableStatus', (status) => useTableStore.getState().receive(status)),
    // A player's change main has checked: applied like a DM's own.
    window.trifold.on('tableIntent', (event) => applyTableIntent(event)),
    // A sheet update the DM accepted, or that was accepted automatically (ADR 0071).
    window.trifold.on('tableSheet', (event) => void applyTableSheet(event)),
    // A player's sheet to read on their PC card (ADR 0078).
    window.trifold.on('tableSheetShare', (event) => void applyTableSheetShare(event)),
    // A roll main made for a player (ADR 0059): into the DM's roll log, as it is into theirs.
    window.trifold.on('tableRoll', (roll) => logTableRoll(roll)),
    // Summons: placed, dismissed or kept as the player asks; upkeep runs here too.
    window.trifold.on('tableSummon', (event) => handleSummonEvent(event)),
    installSummonUpkeep(),
    // A player dragging a token: previews show without saving; a drop moves it.
    window.trifold.on('tableToken', (event) => {
      const presenter = usePresenterStore.getState();
      if (event.kind === 'preview') {
        presenter.setMoving(event.tokenId, {
          x: event.x,
          y: event.y,
          label: event.deviceLabel,
          ...(event.from ? { from: event.from } : {}),
        });
        showPlayerRuler(event.tokenId, event.from, { x: event.x, y: event.y });
      } else if (event.kind === 'previewEnd') {
        presenter.setMoving(event.tokenId, null);
        showPlayerRuler(event.tokenId, undefined, undefined);
      } else {
        useSceneStore.getState().patchTokenAnywhere(event.tokenId, { x: event.x, y: event.y });
        presenter.setMoving(event.tokenId, null);
        showPlayerRuler(event.tokenId, undefined, undefined);
      }
    }),
    useTableStore.subscribe(onTable),
    useCampaignStore.subscribe((s, prev) => {
      const id = s.current?.campaign.id;
      const status = useTableStore.getState().status;
      if (
        id !== prev.current?.campaign.id &&
        status &&
        status.state !== 'off' &&
        status.campaignId !== id
      ) {
        void useTableStore.getState().stop();
      }
      if (s.current !== prev.current) schedule();
    }),
    usePresenterStore.subscribe((s, prev) => {
      if (
        s.liveSource !== prev.liveSource ||
        s.moving !== prev.moving ||
        s.state.scene !== prev.state.scene ||
        s.state.breakScreen !== prev.state.breakScreen ||
        s.state.blackout !== prev.state.blackout ||
        // Going live or ending it shows or hides the table on phones (ADR 0046).
        s.state.live !== prev.state.live ||
        // The TV's overlays, which phones show too.
        s.state.overlays !== prev.state.overlays ||
        s.state.showSceneTitle !== prev.state.showSceneTitle ||
        s.state.combat !== prev.state.combat ||
        s.state.counters !== prev.state.counters ||
        s.state.timer !== prev.state.timer ||
        s.state.area !== prev.state.area
      ) {
        schedule();
      }
    }),
    useCombatStore.subscribe((s, prev) => {
      if (s.state !== prev.state) schedule();
    }),
    useArtStore.subscribe((s, prev) => {
      if (s.byKey !== prev.byKey) schedule();
    }),
  ];
  void useTableStore.getState().load();
  return () => offs.forEach((off) => off());
}

/** The token whose player ruler is on the TV, so clearing it never clears the DM's own ruler. */
let rulerToken: string | null = null;

/**
 * A player's move on the TV (all can see how far it goes): the same ruler the DM's map draws,
 * from where the move began to where the token is planned. Like the DM's, it never shows a line
 * that starts or ends under fog, nor one on a hidden token.
 */
function showPlayerRuler(
  tokenId: string,
  from: { x: number; y: number } | undefined,
  to: { x: number; y: number } | undefined,
): void {
  const presenter = usePresenterStore.getState();
  const scene = presenter.liveSource?.scene;
  const token = scene?.tokens.find((t) => t.id === tokenId);
  if (!scene || !token || !from || !to) {
    if (rulerToken === tokenId) {
      rulerToken = null;
      presenter.setRuler(null);
    }
    return;
  }
  const grid = scene.grid ?? DEFAULT_GRID;
  const fog = activeFog(scene.fog);
  const a = cellCentre(from, grid, token.footprint);
  const b = cellCentre(to, grid, token.footprint);
  const squares = squaresBetween(from, to);
  const shown = !token.hidden && squares > 0 && isRevealed(fog, a) && isRevealed(fog, b);
  if (!shown) {
    // Under fog, on a hidden token or not moved yet: the TV shows no line for it.
    if (rulerToken === tokenId) {
      rulerToken = null;
      presenter.setRuler(null);
    }
    return;
  }
  rulerToken = tokenId;
  presenter.setRuler({ sceneId: scene.id, from: a, to: b, squares });
}
