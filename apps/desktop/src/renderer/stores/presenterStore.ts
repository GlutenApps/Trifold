import { create } from 'zustand';
import {
  iconUrl,
  initialPresenterState,
  mediaUrl,
  type BreakScreen,
  type CombatSummary,
  type Handout,
  type LiveCounter,
  type LiveArea,
  type LiveRuler,
  type LiveTimer,
  type LiveScene,
  type PresenterOverlays,
  type PresenterState,
} from '@trifold/api';
import type { Scene, Token } from '@trifold/schema';
import { cameraRect } from '@trifold/rules';
import { tokensInView } from '../features/presenter/fog';
import { tokenArtUrl } from '../features/presenter/tokenArt';
import { mapSceneBase } from '../features/presenter/liveView';
import { useArtStore } from './artStore';
import { useCampaignStore } from './campaignStore';

/**
 * The authoritative presenter state (DESIGN.md §4.1, §6.5): what the TV shows. Every change
 * goes through `commit`, which stamps the state and pushes it to main, and main broadcasts it
 * to the player window; the player never writes back and never reads the Library. The undo
 * history, the recent list and the stored scene behind the live one are session only and are
 * not pushed. Only the console's features call these actions (Scenes, the TV tab, the strip,
 * hotkeys and the combat mirror in AppShell).
 */
const HISTORY_LIMIT = 20;
const RECENT_LIMIT = 8;

/** A player's drag in progress: where it is, who is dragging, and where the move began. */
export interface PlayerDrag {
  x: number;
  y: number;
  label: string;
  from?: { x: number; y: number };
}

export interface LiveOptions {
  /** Width / height of the player display; used to frame the player camera. */
  aspect: number;
  activeTokenId: string | null;
  tokenStyle: 'engraved' | 'flat' | 'twoTone' | 'plain';
  /**
   * A token's picture (ADR 0033): its own art, a PC's or NPC's portrait, or its creature's art.
   * Without it only a token's own art shows.
   */
  artFor?: (token: Token) => string | undefined;
}

const DEFAULT_OPTIONS: LiveOptions = {
  aspect: 16 / 9,
  activeTokenId: null,
  tokenStyle: 'engraved',
};

/**
 * Turns a stored scene into what the player window renders. Folders don't go live, nor does a
 * map or image scene without an image. Hidden tokens are left out, masked creatures get their
 * masked label, media paths become URLs, and the player camera is framed for the display's
 * aspect (following the active token when the camera mode asks for it).
 */
export function liveSceneFrom(
  scene: Scene,
  campaignSlug: string,
  options: LiveOptions = DEFAULT_OPTIONS,
): LiveScene | null {
  switch (scene.kind) {
    case 'map':
    case 'blankGrid': {
      if (scene.kind === 'map' && !scene.image) return null;
      // Fog (ADR 0029): a token whose centre is under it never reaches the player window, and
      // the player camera frames and follows only what the players can see.
      const { grid, size, fog, labels, shared } = mapSceneBase(scene);
      const artOf = (t: Token) => {
        const url = options.artFor
          ? options.artFor(t)
          : t.art
            ? mediaUrl(campaignSlug, t.art)
            : undefined;
        return url ? { artUrl: url } : {};
      };
      const seen = tokensInView(
        scene.tokens.filter((t) => !t.hidden),
        fog,
        grid,
      );
      const activeTokenId = seen.some((t) => t.id === options.activeTokenId)
        ? options.activeTokenId
        : null;
      return {
        kind: scene.kind,
        id: scene.id,
        title: scene.title,
        ...(scene.image ? { imageUrl: mediaUrl(campaignSlug, scene.image.displayPath) } : {}),
        ...shared,
        tokens: seen.map((t) => ({
          id: t.id,
          kind: t.kind,
          x: t.x,
          y: t.y,
          footprint: t.footprint,
          label: labels.get(t.id) ?? t.label,
          role: t.role,
          ...artOf(t),
          ...(t.glyph ? { glyphUrl: iconUrl(t.glyph) } : {}),
          ...(t.color ? { color: t.color } : {}),
          dead: t.dead,
        })),
        tokenStyle: options.tokenStyle,
        camera: cameraRect(scene.playerCamera, size, grid, seen, options.aspect, activeTokenId),
        ...(fog ? { fog: { shapes: fog.shapes } } : {}),
      };
    }
    case 'title':
      return {
        kind: 'title',
        id: scene.id,
        title: scene.title,
        ...(scene.subtitle ? { subtitle: scene.subtitle } : {}),
        ...(scene.backdrop ? { backdrop: scene.backdrop } : {}),
      };
    case 'image':
      if (!scene.image) return null;
      return {
        kind: 'image',
        id: scene.id,
        title: scene.title,
        imageUrl: mediaUrl(campaignSlug, scene.image.displayPath),
        width: scene.image.width,
        height: scene.image.height,
      };
    default:
      return null;
  }
}

interface PresenterStore {
  /** Authoritative presenter state (DESIGN.md §4.1). Every change is pushed to main. */
  state: PresenterState;
  /** Previous live scenes for the undo-last-scene hotkey. */
  history: Array<{
    scene: LiveScene | null;
    override: boolean | null;
    source: { scene: Scene; campaignSlug: string } | null;
  }>;
  /** Scene ids most recently sent to the TV, newest first. */
  recent: string[];
  /** The live scene's per-scene title override, so the global toggle can be re-applied. */
  liveOverride: boolean | null;
  /** The stored scene behind the live one, so token moves and camera changes can re-derive it. */
  liveSource: { scene: Scene; campaignSlug: string } | null;
  /** Player display aspect and token style; the shell keeps these current. */
  liveOptions: Pick<LiveOptions, 'aspect' | 'tokenStyle'>;
  /**
   * Tokens a player is dragging on their phone (ADR 0043): where the drag is now and
   * who is dragging. Shown on the TV and the console map, never saved; the drop moves the token
   * for real.
   */
  moving: Record<string, PlayerDrag>;
  setMoving(tokenId: string, at: PlayerDrag | null): void;

  showScene(scene: Scene, campaignSlug: string): boolean;
  /**
   * Re-derives the live scene from an edited copy without touching history. Pushes are
   * coalesced to one per animation frame so token drags mirror at the display rate.
   */
  syncLiveScene(scene: Scene): void;
  setLiveOptions(options: Partial<Pick<LiveOptions, 'aspect' | 'tokenStyle'>>): void;
  /**
   * Takes the live scene off the TV and leaves nothing in its place. Unlike a blackout, the
   * overlays (initiative, timers, counters, handouts) stay up, so a blackout in force lifts
   * with it; undo puts the scene back.
   */
  clearScene(): void;
  /**
   * The open campaign changed, or was rewritten under the console (a Replace import, the sample
   * put back): what the TV showed of it goes, with its undo history and recent scenes. Whether
   * the table is live, and the overlay switches, stay as they are.
   */
  forgetCampaign(): void;
  undo(): void;
  /** Turns the table's output on or off (ADR 0046); the window and music follow in stores/live. */
  setLive(on: boolean): void;
  setBlackout(on: boolean): void;
  toggleBlackout(): void;
  setOverlay<K extends keyof PresenterOverlays>(key: K, value: boolean): void;
  showHandout(handout: Handout): void;
  clearHandout(): void;
  showBreak(title: string, subtitle?: string, minutes?: number): void;
  clearBreak(): void;
  setCombat(summary: CombatSummary | null): void;
  /** The counters marked Show on TV (ADR 0019); the shell keeps these current. */
  setCounters(counters: LiveCounter[]): void;
  /** The timer marked Show on TV (ADR 0021), or null; the shell keeps it current. */
  setTimer(timer: LiveTimer | null): void;
  /**
   * The movement ruler to show on the TV, or null (DESIGN.md §6.5). The map editor decides
   * whether the players may see it; pushes are coalesced to one per frame like a token drag.
   */
  setRuler(ruler: LiveRuler | null): void;
  /** The area shape to show on the TV and phones, or null (ADR 0050); coalesced like the ruler. */
  setArea(area: LiveArea | null): void;
  /** The player connector's join code on the TV (ADR 0043), or null to take it down. */
  setJoinCode(joinCode: PresenterState['joinCode']): void;
}

/**
 * The map token of the combatant whose turn it is, or null outside a fight or when that
 * combatant has no token. It is what a `follow` camera centres on, so the live map is
 * re-derived with it whenever the turn changes.
 */
function activeTokenOf(combat: CombatSummary | null): string | null {
  if (!combat?.activeId) return null;
  return combat.entries.find((e) => e.id === combat.activeId)?.tokenId ?? null;
}

export const usePresenterStore = create<PresenterStore>((set, get) => {
  const commit = (next: Omit<PresenterState, 'updatedAt'>): void => {
    const state: PresenterState = { ...next, updatedAt: Date.now() };
    set({ state });
    void window.trifold.presenter.push(state);
  };

  let frame: number | null = null;
  const commitCoalesced = (next: Omit<PresenterState, 'updatedAt'>): void => {
    const state: PresenterState = { ...next, updatedAt: Date.now() };
    set({ state });
    if (frame !== null) return;
    const raf =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (cb: () => void) => window.setTimeout(cb, 16);
    frame = raf(() => {
      frame = null;
      void window.trifold.presenter.push(get().state);
    });
  };

  /** The scene as it shows while players drag tokens: their drags in place of the stored spots. */
  const withMoving = (scene: Scene): Scene => {
    const moving = get().moving;
    if (!Object.keys(moving).length) return scene;
    return {
      ...scene,
      tokens: scene.tokens.map((t) => {
        const m = moving[t.id];
        return m ? { ...t, x: m.x, y: m.y } : t;
      }),
    };
  };

  const optionsFor = (combat: CombatSummary | null): LiveOptions => ({
    ...get().liveOptions,
    activeTokenId: activeTokenOf(combat),
    artFor: (t) => tokenArtUrl(t, get().liveSource?.campaignSlug),
  });

  return {
    state: initialPresenterState,
    history: [],
    recent: [],
    liveOverride: null,
    liveSource: null,
    liveOptions: { aspect: DEFAULT_OPTIONS.aspect, tokenStyle: DEFAULT_OPTIONS.tokenStyle },
    moving: {},

    setMoving(tokenId, at) {
      const moving = { ...get().moving };
      if (at) moving[tokenId] = at;
      else if (!(tokenId in moving)) return;
      else delete moving[tokenId];
      set({ moving });
      const { liveSource, state } = get();
      if (!liveSource || state.scene?.id !== liveSource.scene.id) return;
      const live = liveSceneFrom(
        withMoving(liveSource.scene),
        liveSource.campaignSlug,
        optionsFor(state.combat),
      );
      if (live) commitCoalesced({ ...state, scene: live });
    },

    showScene(scene, campaignSlug) {
      const live = liveSceneFrom(withMoving(scene), campaignSlug, optionsFor(get().state.combat));
      if (!live) return false;
      const { state, history, recent, liveOverride, liveSource } = get();
      set({
        history: [
          ...history.slice(-(HISTORY_LIMIT - 1)),
          { scene: state.scene, override: liveOverride, source: liveSource },
        ],
        recent: [scene.id, ...recent.filter((id) => id !== scene.id)].slice(0, RECENT_LIMIT),
        liveOverride: scene.showTitleOverride,
        liveSource: { scene, campaignSlug },
      });
      commit({
        ...state,
        blackout: false,
        scene: live,
        showSceneTitle: scene.showTitleOverride ?? state.overlays.sceneTitle,
      });
      return true;
    },

    syncLiveScene(scene) {
      const { state, liveSource } = get();
      if (!liveSource || !state.scene || state.scene.id !== scene.id) return;
      const live = liveSceneFrom(
        withMoving(scene),
        liveSource.campaignSlug,
        optionsFor(state.combat),
      );
      if (!live) return;
      set({ liveSource: { ...liveSource, scene } });
      commitCoalesced({ ...state, scene: live });
    },

    setLiveOptions(options) {
      const liveOptions = { ...get().liveOptions, ...options };
      set({ liveOptions });
      const { liveSource, state } = get();
      if (liveSource && state.scene?.id === liveSource.scene.id) {
        const live = liveSceneFrom(
          withMoving(liveSource.scene),
          liveSource.campaignSlug,
          optionsFor(state.combat),
        );
        if (live) commit({ ...state, scene: live });
      }
    },

    clearScene() {
      const { state, history, liveOverride, liveSource } = get();
      if (!state.scene) return;
      set({
        history: [
          ...history.slice(-(HISTORY_LIMIT - 1)),
          { scene: state.scene, override: liveOverride, source: liveSource },
        ],
        liveOverride: null,
        liveSource: null,
      });
      // Nothing live with the overlays up is the point, so a blackout lifts with the scene.
      commit({ ...state, scene: null, blackout: false, showSceneTitle: state.overlays.sceneTitle });
    },

    forgetCampaign() {
      const { state, history, recent, liveSource } = get();
      const held =
        state.scene ||
        state.handout ||
        state.breakScreen ||
        state.combat ||
        state.ruler ||
        state.area ||
        history.length ||
        recent.length ||
        liveSource;
      if (!held) return;
      set({ history: [], recent: [], liveOverride: null, liveSource: null, moving: {} });
      commit({
        ...state,
        scene: null,
        handout: null,
        breakScreen: null,
        combat: null,
        ruler: null,
        area: null,
        showSceneTitle: state.overlays.sceneTitle,
      });
    },

    undo() {
      const { history, state } = get();
      const previous = history[history.length - 1];
      if (!previous) return;
      set({
        history: history.slice(0, -1),
        liveOverride: previous.override,
        liveSource:
          previous.scene && previous.source?.scene.id === previous.scene.id
            ? previous.source
            : null,
      });
      // Going back to "nothing live" leaves the overlays up, the same as taking a scene off.
      commit({
        ...state,
        scene: previous.scene,
        blackout: previous.scene ? false : state.blackout,
        showSceneTitle: previous.override ?? state.overlays.sceneTitle,
      });
    },

    setLive(on) {
      if (get().state.live === on) return;
      commit({ ...get().state, live: on });
    },

    setBlackout(on) {
      commit({ ...get().state, blackout: on });
    },

    toggleBlackout() {
      get().setBlackout(!get().state.blackout);
    },

    setOverlay(key, value) {
      const { state, liveOverride } = get();
      const overlays = { ...state.overlays, [key]: value };
      commit({
        ...state,
        overlays,
        showSceneTitle: key === 'sceneTitle' ? (liveOverride ?? value) : state.showSceneTitle,
      });
    },

    showHandout(handout) {
      commit({ ...get().state, handout, blackout: false });
    },

    clearHandout() {
      commit({ ...get().state, handout: null });
    },

    showBreak(title, subtitle, minutes) {
      const breakScreen: BreakScreen = {
        title,
        ...(subtitle ? { subtitle } : {}),
        ...(minutes && minutes > 0 ? { endsAt: Date.now() + minutes * 60_000 } : {}),
      };
      commit({ ...get().state, breakScreen, blackout: false });
    },

    clearBreak() {
      commit({ ...get().state, breakScreen: null });
    },

    setCombat(summary) {
      const { state, liveSource } = get();
      if (JSON.stringify(state.combat) === JSON.stringify(summary)) return;
      // A follow camera moves with the active turn, so re-derive the map when the turn changes.
      const scene =
        liveSource && state.scene?.id === liveSource.scene.id && state.scene.kind !== 'title'
          ? (liveSceneFrom(
              withMoving(liveSource.scene),
              liveSource.campaignSlug,
              optionsFor(summary),
            ) ?? state.scene)
          : state.scene;
      commit({ ...state, combat: summary, scene });
    },

    setCounters(counters) {
      const { state } = get();
      if (JSON.stringify(state.counters) === JSON.stringify(counters)) return;
      commit({ ...state, counters });
    },

    setTimer(timer) {
      const { state } = get();
      if (JSON.stringify(state.timer) === JSON.stringify(timer)) return;
      commit({ ...state, timer });
    },

    setRuler(ruler) {
      const { state } = get();
      if (JSON.stringify(state.ruler ?? null) === JSON.stringify(ruler)) return;
      commitCoalesced({ ...state, ruler });
    },

    setArea(area) {
      const { state } = get();
      if (JSON.stringify(state.area ?? null) === JSON.stringify(area)) return;
      commitCoalesced({ ...state, area });
    },

    setJoinCode(joinCode) {
      const { state } = get();
      if (JSON.stringify(state.joinCode ?? null) === JSON.stringify(joinCode ?? null)) return;
      commit({ ...state, joinCode });
    },
  };
});

// New or removed creature art shows on the TV at once (ADR 0033).
useArtStore.subscribe((s, prev) => {
  if (s.byKey !== prev.byKey) usePresenterStore.getState().setLiveOptions({});
});

// What the TV shows belongs to the campaign open: another one (or none) starts with nothing on it.
useCampaignStore.subscribe((s, prev) => {
  if (prev.current && s.current?.campaign.id !== prev.current.campaign.id) {
    usePresenterStore.getState().forgetCampaign();
  }
});
