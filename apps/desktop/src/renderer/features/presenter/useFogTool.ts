import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { DEFAULT_GRID, type Point } from '@trifold/rules';
import type { FogShape, Scene, SceneFog } from '@trifold/schema';
import { comboOf, registerHotkey } from '../../hotkeys';
import { addShape, dragRect, polyShape, rectShape, type FogMode } from './fog';

/** The fog tool (ADR 0029): what a shape does, and how it is drawn. */
export interface FogTool {
  mode: FogMode;
  shape: 'rect' | 'poly';
}

const NO_FOG: SceneFog = { enabled: false, shapes: [] };
const FOG_UNDO_LIMIT = 50;

/**
 * The map's fog of war tool (ADR 0029): the brush, the rectangle or polygon being drawn, and
 * Undo for this session. `active` is true while the fog tools are open; only then does Ctrl+Z
 * undo a fog change, so it never shadows typing.
 */
export function useFogTool(scene: Scene, patch: (p: Partial<Scene>) => void, active: boolean) {
  const [fogTool, setFogTool] = useState<FogTool>({ mode: 'reveal', shape: 'rect' });
  /** A rectangle being dragged, in map pixels; `free` when Alt turned off the grid snap. */
  const [fogDrag, setFogDrag] = useState<{ a: Point; b: Point; free: boolean } | null>(null);
  /** A polygon being clicked out, and where the pointer is for its closing edge. */
  const [fogPoints, setFogPoints] = useState<Point[]>([]);
  const [fogHover, setFogHover] = useState<Point | null>(null);
  /** Earlier fogs for Undo, this session only. */
  const [fogUndo, setFogUndo] = useState<SceneFog[]>([]);

  const fog = scene.fog ?? NO_FOG;
  const grid = scene.grid ?? DEFAULT_GRID;
  /** Rectangles snap to whole cells when the scene has a grid (Alt draws freely). */
  const fogGrid = scene.grid || scene.kind === 'blankGrid' ? grid : null;
  const setFog = (next: SceneFog) => {
    setFogUndo((u) => [...u.slice(-(FOG_UNDO_LIMIT - 1)), fog]);
    patch({ fog: next });
  };
  /** A drawn shape turns the fog on: drawing is how the DM starts using it. */
  const addFog = (shape: FogShape) =>
    setFog({ enabled: true, shapes: addShape(fog.shapes, shape) });
  const undoFog = () => {
    const previous = fogUndo[fogUndo.length - 1];
    if (!previous) return;
    setFogUndo((u) => u.slice(0, -1));
    patch({ fog: previous });
  };
  const closeFogPolygon = (points: Point[] = fogPoints) => {
    const shape = polyShape(fogTool.mode, points);
    if (shape) addFog(shape);
    setFogPoints([]);
    setFogHover(null);
  };
  const fogUndoRef = useRef(undoFog);
  fogUndoRef.current = undoFog;
  // A new scene starts its own undo history.
  useEffect(() => {
    setFogUndo([]);
    setFogPoints([]);
    setFogDrag(null);
  }, [scene.id]);

  useEffect(() => {
    if (!active) return;
    return registerHotkey({
      id: 'map.fog.undo',
      combo: comboOf('map.fog.undo'),
      description: 'Undo the last fog change',
      run: () => fogUndoRef.current(),
    });
  }, [active]);

  /** Drops whatever is half drawn. */
  const cancel = () => {
    setFogPoints([]);
    setFogHover(null);
    setFogDrag(null);
  };

  /**
   * The left button's press in fog mode: a rectangle starts its drag (true: the map captures
   * the pointer), a polygon takes a corner. `zoom` is the DM camera's, for how near a click must
   * be to a corner.
   */
  const down = (at: Point, altKey: boolean, zoom: number): boolean => {
    if (fogTool.shape === 'rect') {
      setFogDrag({ a: at, b: at, free: altKey });
      return true;
    }
    const near = (p: Point | undefined) => !!p && Math.hypot(p.x - at.x, p.y - at.y) * zoom < 10;
    // Clicking the first corner again closes it; a second click on the last corner is ignored.
    if (fogPoints.length >= 3 && near(fogPoints[0])) closeFogPolygon();
    else if (!near(fogPoints[fogPoints.length - 1])) setFogPoints([...fogPoints, at]);
    return false;
  };

  const move = (at: Point, altKey: boolean) => {
    if (fogDrag) setFogDrag({ ...fogDrag, b: at, free: altKey });
    else if (fogPoints.length) setFogHover(at);
  };

  const up = () => {
    if (fogDrag) {
      const r = dragRect(fogDrag.a, fogDrag.b, fogDrag.free ? null : fogGrid);
      // A click without a drag reveals one cell on a grid, nothing without one.
      if (r.w > 0 && r.h > 0) addFog(rectShape(fogTool.mode, r));
      setFogDrag(null);
    }
  };

  /** A polygon in progress takes the keys first: true when this key was its. */
  const keyDown = (e: KeyboardEvent<HTMLElement>): boolean => {
    if (!fogPoints.length) return false;
    // A polygon in progress: Enter closes it, Backspace drops a corner, Escape drops it.
    if (e.key === 'Enter') closeFogPolygon();
    if (e.key === 'Backspace') setFogPoints(fogPoints.slice(0, -1));
    if (e.key === 'Escape') {
      e.stopPropagation();
      setFogPoints([]);
      setFogHover(null);
    }
    return true;
  };

  return {
    fog,
    fogGrid,
    fogTool,
    setFogTool,
    fogDrag,
    fogPoints,
    setFogPoints,
    fogHover,
    fogUndo,
    setFog,
    addFog,
    undoFog,
    closeFogPolygon,
    cancel,
    down,
    move,
    up,
    keyDown,
  };
}

export type FogToolState = ReturnType<typeof useFogTool>;
