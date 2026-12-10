import { useEffect, useRef, useState } from 'react';
import type { LiveRuler } from '@trifold/api';
import { cellAt, cellCentre, squaresBetween, type Point } from '@trifold/rules';
import type { Scene } from '@trifold/schema';
import { usePresenterStore } from '../../stores/presenterStore';
import { activeFog, isRevealed } from './fog';

/**
 * A measurement on the console map (DESIGN.md §6.5): from and to as square centres in map pixels.
 */
export interface Measure {
  from: Point;
  to: Point;
  squares: number;
  /** A token being dragged, so the TV can leave out one the players cannot see. */
  tokenId?: string;
}

/**
 * The movement ruler (DESIGN.md §6.5): the ruler tool's measurement, how far a dragged token has
 * moved, and the TV's copy of whichever is showing while this map is live.
 */
export function useRulerTool(
  scene: Scene,
  grid: NonNullable<Scene['grid']>,
  liveSceneId: string | null,
) {
  /** The ruler tool's measurement, kept after the drag until Escape or a new one. */
  const [ruler, setRuler] = useState<Measure | null>(null);
  /** Where the ruler drag started, in grid cells, while the button is down. */
  const rulerStart = useRef<Point | null>(null);
  /** How far the token being dragged has moved, shown only during the drag. */
  const [tokenMeasure, setTokenMeasure] = useState<Measure | null>(null);

  /** The left button's press in ruler mode, at a point in map pixels. */
  const down = (at: Point) => {
    const cell = cellAt(at, grid);
    rulerStart.current = cell;
    const centre = cellCentre(cell, grid);
    setRuler({ from: centre, to: centre, squares: 0 });
  };
  /** The drag, while the button is down; false when there is no ruler drag. */
  const move = (at: Point): boolean => {
    const start = rulerStart.current;
    if (!start) return false;
    const cell = cellAt(at, grid);
    setRuler({
      from: cellCentre(start, grid),
      to: cellCentre(cell, grid),
      squares: squaresBetween(start, cell),
    });
    return true;
  };
  const up = () => {
    rulerStart.current = null;
  };
  const cancel = () => {
    setRuler(null);
    rulerStart.current = null;
  };

  // ---------- movement ruler on the TV (DESIGN.md §6.5) ----------
  /** What the console shows: a token being dragged, else the ruler tool's measurement. */
  const measure = tokenMeasure ?? ruler;
  const setLiveRuler = usePresenterStore((s) => s.setRuler);
  // The TV mirrors it while this map is live, unless that would show what the players cannot
  // see: an end under fog, or a hidden token being dragged.
  const liveRuler: LiveRuler | null = (() => {
    if (!measure || liveSceneId !== scene.id) return null;
    const token = measure.tokenId ? scene.tokens.find((t) => t.id === measure.tokenId) : null;
    if (token?.hidden) return null;
    const shown = activeFog(scene.fog);
    if (!isRevealed(shown, measure.from) || !isRevealed(shown, measure.to)) return null;
    return { sceneId: scene.id, from: measure.from, to: measure.to, squares: measure.squares };
  })();
  const liveRulerKey = JSON.stringify(liveRuler);
  useEffect(() => {
    setLiveRuler(liveRulerKey === 'null' ? null : (JSON.parse(liveRulerKey) as LiveRuler));
  }, [liveRulerKey, setLiveRuler]);
  // Leaving the map takes its ruler off the TV.
  useEffect(() => () => setLiveRuler(null), [setLiveRuler]);

  return { ruler, setRuler, setTokenMeasure, measure, down, move, up, cancel };
}
