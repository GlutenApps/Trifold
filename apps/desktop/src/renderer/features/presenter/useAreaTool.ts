import { useEffect, useRef, useState } from 'react';
import type { LiveArea } from '@trifold/api';
import {
  AREA_DEFAULT_FT,
  areaLabel,
  areaOutline,
  areaSquares,
  cellCentre,
  snapToCorner,
  type AreaKind,
  type AreaShape,
  type Point,
} from '@trifold/rules';
import type { Scene, Token } from '@trifold/schema';
import { usePresenterStore } from '../../stores/presenterStore';
import { activeFog, isRevealed } from './fog';

/**
 * The area-shape tool (ADR 0050): which shape and its size, the shape drawn (kept until Escape or
 * Clear), and the TV's and phones' copy of it while this map is live.
 */
export function useAreaTool(
  scene: Scene,
  grid: NonNullable<Scene['grid']>,
  size: { width: number; height: number },
  liveSceneId: string | null,
) {
  const [areaTool, setAreaTool] = useState<{ kind: AreaKind; sizeFt: number }>({
    kind: 'cone',
    sizeFt: AREA_DEFAULT_FT.cone,
  });
  const [area, setArea] = useState<AreaShape | null>(null);
  /** True while the left button aims the shape. */
  const areaAiming = useRef(false);
  /** The token the press that starts a shape landed on, if any. */
  const areaToken = useRef<Token | null>(null);

  /** A new shape or size reshapes the one drawn, from the same origin and aim. */
  const pickArea = (next: { kind: AreaKind; sizeFt: number }) => {
    setAreaTool(next);
    if (area) setArea({ ...area, ...next });
  };

  /**
   * The left button's press in area mode (ADR 0050): the point of origin on the nearest grid
   * corner, or on a token the creature the effect comes from; the drag then aims the shape.
   */
  const down = (at: Point) => {
    const token = areaToken.current;
    areaToken.current = null;
    if (token) {
      // From a creature: its space's centre and half its width (ADR 0050).
      const centre = cellCentre({ x: token.x, y: token.y }, grid, token.footprint);
      const half = ((token.footprint ?? 1) * grid.cellPx) / 2;
      setArea({ ...areaTool, origin: centre, aim: at, from: { ...centre, half } });
    } else {
      const origin = snapToCorner(at, grid);
      setArea({ ...areaTool, origin, aim: at });
    }
    areaAiming.current = true;
  };
  /** The drag, while the shape is aimed; false when nothing is being aimed. */
  const move = (at: Point): boolean => {
    if (!areaAiming.current || !area) return false;
    setArea({ ...area, aim: at });
    return true;
  };
  const up = () => {
    areaAiming.current = false;
  };
  const cancel = () => {
    setArea(null);
    areaAiming.current = false;
  };

  // ---------- area shapes on the TV and phones (ADR 0050) ----------
  const areaDrawn = area
    ? {
        label: areaLabel(area.kind, area.sizeFt, area.from !== undefined),
        outline: areaOutline(area, grid),
        squares: areaSquares(area, grid, size),
      }
    : null;
  const setLiveArea = usePresenterStore((s) => s.setArea);
  // Like the ruler, a shape whose point of origin is under fog stays off the TV and phones; the
  // squares it covers under fog are hidden there anyway.
  const liveArea: LiveArea | null =
    areaDrawn && area && liveSceneId === scene.id && isRevealed(activeFog(scene.fog), area.origin)
      ? { sceneId: scene.id, ...areaDrawn }
      : null;
  const liveAreaKey = JSON.stringify(liveArea);
  useEffect(() => {
    setLiveArea(liveAreaKey === 'null' ? null : (JSON.parse(liveAreaKey) as LiveArea));
  }, [liveAreaKey, setLiveArea]);
  useEffect(() => () => setLiveArea(null), [setLiveArea]);

  return { areaTool, area, setArea, areaToken, areaDrawn, pickArea, down, move, up, cancel };
}

export type AreaToolState = ReturnType<typeof useAreaTool>;
