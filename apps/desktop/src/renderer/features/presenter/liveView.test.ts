import { describe, expect, it } from 'vitest';
import { initialPresenterState, type CombatSummary, type PresenterState } from '@trifold/api';
import type { Scene } from '@trifold/schema';
import { mapSceneBase, shownOverlays } from './liveView';

const scene = (extra: Partial<Scene>): Scene =>
  ({ id: 's1', kind: 'blankGrid', title: 'Mill yard', tokens: [], ...extra }) as unknown as Scene;

describe('mapSceneBase', () => {
  it('gives a blank grid its default size, a parchment backdrop and the default grid', () => {
    const base = mapSceneBase(scene({}));
    expect(base.shared).toEqual({
      width: 30 * 70,
      height: 20 * 70,
      backdrop: 'parchment',
      grid: { cellPx: 70, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, visible: true },
    });
    expect(base.fog).toBeNull();
  });

  it('takes a map’s size from its image, its own backdrop and grid, and fog only when it is on', () => {
    const grid = {
      cellPx: 50,
      offsetX: 4,
      offsetY: 6,
      color: '#ffffff',
      opacity: 0.5,
      showToPlayers: false,
    };
    const fog = { enabled: true, shapes: [] };
    const base = mapSceneBase(
      scene({
        kind: 'map',
        image: { width: 1200, height: 800 },
        backdrop: 'slate',
        grid,
        fog,
      } as unknown as Partial<Scene>),
    );
    expect(base.shared).toEqual({
      width: 1200,
      height: 800,
      backdrop: 'slate',
      grid: { cellPx: 50, offsetX: 4, offsetY: 6, color: '#ffffff', opacity: 0.5, visible: false },
    });
    expect(base.fog).toBe(fog);
    expect(base.grid).toBe(grid);
    expect(
      mapSceneBase(scene({ kind: 'map', image: { width: 1, height: 1 } } as never)).shared.backdrop,
    ).toBe('dark');
    expect(mapSceneBase(scene({ fog: { enabled: false, shapes: [] } } as never)).fog).toBeNull();
  });
});

describe('shownOverlays', () => {
  const combat = { round: 2, activeId: 'a', entries: [] } as unknown as CombatSummary;
  const live = { kind: 'image', id: 's1', title: 'The mill' } as PresenterState['scene'];
  const all: PresenterState = {
    ...initialPresenterState,
    scene: live,
    showSceneTitle: true,
    combat,
    timer: { id: 't', name: 'Tide' } as unknown as PresenterState['timer'],
    counters: [{ id: 'c', name: 'Torches' }] as unknown as PresenterState['counters'],
    overlays: {
      ...initialPresenterState.overlays,
      initiativeStrip: true,
      pcHealthBars: true,
      roundCounter: true,
      timers: true,
      counters: true,
    },
  };

  it('shows each overlay whose switch is on', () => {
    expect(shownOverlays(all)).toEqual({
      sceneTitle: 'The mill',
      strip: combat,
      healthBars: true,
      round: 2,
      timer: all.timer,
      counters: all.counters,
    });
  });

  it('shows none whose switch is off', () => {
    const off = shownOverlays({
      ...all,
      showSceneTitle: false,
      overlays: {
        ...all.overlays,
        initiativeStrip: false,
        pcHealthBars: false,
        roundCounter: false,
        timers: false,
        counters: false,
      },
    });
    expect(off).toEqual({
      sceneTitle: undefined,
      strip: null,
      healthBars: false,
      round: undefined,
      timer: null,
      counters: [],
    });
  });

  it('leaves a title card’s name to the card, and the round until a fight has begun', () => {
    const title = { kind: 'title', id: 's2', title: 'Chapter two' } as PresenterState['scene'];
    expect(shownOverlays({ ...all, scene: title }).sceneTitle).toBeUndefined();
    expect(shownOverlays({ ...all, scene: null }).sceneTitle).toBeUndefined();
    expect(shownOverlays({ ...all, combat: { ...combat, round: 0 } }).round).toBeUndefined();
    expect(shownOverlays({ ...all, combat: null })).toMatchObject({
      strip: null,
      round: undefined,
    });
  });
});
