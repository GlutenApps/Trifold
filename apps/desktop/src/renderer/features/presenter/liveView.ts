import type { PresenterState } from '@trifold/api';
import { activeFog } from '@trifold/rules';
import type { Scene } from '@trifold/schema';
import { DEFAULT_GRID, mapSize } from './mapMath';
import { tokenPlayerLabels } from './tokenLabels';

/**
 * What the TV shows, worked out once for its two readers: the player window (`liveSceneFrom`
 * and `PlayerScreen`) and the snapshot the phones follow (`players/snapshot.ts`). Phones show
 * what the TV shows (ADR 0046), so the rules both go by live here and nowhere else.
 */

/**
 * The parts of a map scene the TV and the phones say alike: its size, backdrop and the grid as
 * players see it, with the grid, the fog in force and the players' token labels each goes on to
 * use. Tokens are not here: the TV drops hidden and fogged ones, the snapshot keeps them for
 * main to filter per device.
 */
export function mapSceneBase(scene: Scene) {
  const grid = scene.grid ?? DEFAULT_GRID;
  const size = mapSize(scene);
  return {
    grid,
    size,
    /** Fog (ADR 0029), or null when the scene has none switched on. */
    fog: activeFog(scene.fog),
    labels: tokenPlayerLabels(scene.tokens),
    /** The fields a live map and a table map carry under the same names. */
    shared: {
      width: size.width,
      height: size.height,
      backdrop:
        scene.backdrop ?? (scene.kind === 'blankGrid' ? ('parchment' as const) : ('dark' as const)),
      grid: {
        cellPx: grid.cellPx,
        offsetX: grid.offsetX,
        offsetY: grid.offsetY,
        color: grid.color,
        opacity: grid.opacity,
        visible: grid.showToPlayers,
      },
    },
  };
}

type OverlayState = Pick<PresenterState, 'scene' | 'overlays'> &
  Partial<Pick<PresenterState, 'showSceneTitle' | 'combat' | 'timer' | 'counters'>>;

/**
 * Which overlays show over the scene, each behind its own switch. It does not ask whether the
 * TV is live or blacked out: the player window draws a blackout itself, and the phones'
 * snapshot checks both before it asks.
 */
export function shownOverlays(state: OverlayState) {
  const { scene, overlays } = state;
  const combat = state.combat ?? null;
  return {
    /** The scene's name in its corner; a title card says its own. */
    sceneTitle: scene && scene.kind !== 'title' && state.showSceneTitle ? scene.title : undefined,
    /** The fight to draw the initiative strip from, or null. */
    strip: combat && overlays.initiativeStrip ? combat : null,
    healthBars: overlays.pcHealthBars,
    /** The round to show, once a fight has begun. */
    round: combat && overlays.roundCounter && combat.round > 0 ? combat.round : undefined,
    timer: overlays.timers ? (state.timer ?? null) : null,
    counters: overlays.counters ? (state.counters ?? []) : [],
  };
}
