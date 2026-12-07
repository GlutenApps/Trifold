import { describe, expect, it } from 'vitest';
import { inPolygon, isRevealed, type FogShapeLike } from '@trifold/rules';
import { paintFog } from './fogImage';

/** One call or property write on the fake context, in order. */
type Op =
  | { op: 'save' | 'restore' | 'beginPath' | 'closePath' | 'fill' }
  | { op: 'fillRect' | 'rect'; args: [number, number, number, number] }
  | { op: 'moveTo' | 'lineTo'; args: [number, number] }
  | { op: 'set'; prop: 'fillStyle' | 'globalCompositeOperation'; value: string };

/** A 2D context that records what is drawn instead of drawing it. */
function recordingContext() {
  const ops: Op[] = [];
  const ctx = {
    save: () => ops.push({ op: 'save' }),
    restore: () => ops.push({ op: 'restore' }),
    beginPath: () => ops.push({ op: 'beginPath' }),
    closePath: () => ops.push({ op: 'closePath' }),
    fill: () => ops.push({ op: 'fill' }),
    fillRect: (x: number, y: number, w: number, h: number) =>
      ops.push({ op: 'fillRect', args: [x, y, w, h] }),
    rect: (x: number, y: number, w: number, h: number) =>
      ops.push({ op: 'rect', args: [x, y, w, h] }),
    moveTo: (x: number, y: number) => ops.push({ op: 'moveTo', args: [x, y] }),
    lineTo: (x: number, y: number) => ops.push({ op: 'lineTo', args: [x, y] }),
    set fillStyle(value: string) {
      ops.push({ op: 'set', prop: 'fillStyle', value });
    },
    set globalCompositeOperation(value: string) {
      ops.push({ op: 'set', prop: 'globalCompositeOperation', value });
    },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, ops };
}

type Path =
  { kind: 'rect'; x: number; y: number; w: number; h: number } | { kind: 'poly'; points: number[] };

const inPath = (p: Path, x: number, y: number): boolean =>
  p.kind === 'rect'
    ? x >= p.x && x <= p.x + p.w && y >= p.y && y <= p.y + p.h
    : inPolygon({ x, y }, p.points);

/**
 * Replays the recorded calls the way a canvas composites them: `source-over` paints black,
 * `destination-out` clears. Returns whether the point ends up black (fogged).
 */
function foggedAt(ops: readonly Op[], x: number, y: number): boolean {
  let composite = 'source-over';
  let paths: Path[] = [];
  let poly: number[] | null = null;
  let black = false;
  const paint = (hit: boolean) => {
    if (!hit) return;
    if (composite === 'source-over') black = true;
    else if (composite === 'destination-out') black = false;
    else throw new Error(`unexpected composite ${composite}`);
  };
  for (const o of ops) {
    switch (o.op) {
      case 'set':
        if (o.prop === 'globalCompositeOperation') composite = o.value;
        break;
      case 'fillRect': {
        const [rx, ry, rw, rh] = o.args;
        paint(inPath({ kind: 'rect', x: rx, y: ry, w: rw, h: rh }, x, y));
        break;
      }
      case 'beginPath':
        paths = [];
        poly = null;
        break;
      case 'rect': {
        const [rx, ry, rw, rh] = o.args;
        paths.push({ kind: 'rect', x: rx, y: ry, w: rw, h: rh });
        break;
      }
      case 'moveTo':
        poly = [...o.args];
        paths.push({ kind: 'poly', points: poly });
        break;
      case 'lineTo':
        poly!.push(...o.args);
        break;
      case 'fill':
        paint(paths.some((p) => inPath(p, x, y)));
        break;
      default:
        break;
    }
  }
  return black;
}

const W = 400;
const H = 300;

function paint(shapes: FogShapeLike[]) {
  const { ctx, ops } = recordingContext();
  paintFog(ctx, W, H, shapes);
  return ops;
}

describe('paintFog', () => {
  it('starts with the whole map black, inside one save and restore', () => {
    const ops = paint([]);
    expect(ops[0]).toEqual({ op: 'save' });
    expect(ops.at(-1)).toEqual({ op: 'restore' });
    expect(ops).toContainEqual({ op: 'set', prop: 'fillStyle', value: '#000' });
    expect(ops).toContainEqual({ op: 'fillRect', args: [0, 0, W, H] });
    expect(foggedAt(ops, 10, 10)).toBe(true);
    expect(foggedAt(ops, W - 1, H - 1)).toBe(true);
  });

  it('clears a revealed rectangle and nothing else', () => {
    const ops = paint([{ mode: 'reveal', kind: 'rect', x: 50, y: 40, w: 100, h: 60 }]);
    expect(ops).toContainEqual({
      op: 'set',
      prop: 'globalCompositeOperation',
      value: 'destination-out',
    });
    expect(ops).toContainEqual({ op: 'rect', args: [50, 40, 100, 60] });
    expect(foggedAt(ops, 100, 70)).toBe(false);
    expect(foggedAt(ops, 10, 10)).toBe(true);
    expect(foggedAt(ops, 200, 70)).toBe(true);
  });

  it('paints a hidden shape black again over an earlier reveal', () => {
    const ops = paint([
      { mode: 'reveal', kind: 'rect', x: 0, y: 0, w: 200, h: 200 },
      { mode: 'hide', kind: 'rect', x: 50, y: 50, w: 50, h: 50 },
    ]);
    expect(foggedAt(ops, 20, 20)).toBe(false);
    expect(foggedAt(ops, 75, 75)).toBe(true);
  });

  it('applies shapes in order: a later reveal wins over an earlier hide', () => {
    const ops = paint([
      { mode: 'reveal', kind: 'all' },
      { mode: 'hide', kind: 'rect', x: 0, y: 0, w: 100, h: 100 },
      { mode: 'reveal', kind: 'rect', x: 25, y: 25, w: 50, h: 50 },
    ]);
    expect(foggedAt(ops, 50, 50)).toBe(false);
    expect(foggedAt(ops, 10, 10)).toBe(true);
    expect(foggedAt(ops, 300, 200)).toBe(false);
  });

  it('reveal all clears the whole map and hide all blacks it out again', () => {
    const revealed = paint([{ mode: 'reveal', kind: 'all' }]);
    expect(revealed).toContainEqual({ op: 'rect', args: [0, 0, W, H] });
    expect(foggedAt(revealed, 1, 1)).toBe(false);
    expect(foggedAt(revealed, W - 1, H - 1)).toBe(false);

    const hidden = paint([
      { mode: 'reveal', kind: 'all' },
      { mode: 'hide', kind: 'all' },
    ]);
    expect(foggedAt(hidden, 1, 1)).toBe(true);
  });

  it('traces a polygon from its first point, closes it and fills inside only', () => {
    const triangle = [100, 50, 300, 50, 200, 250];
    const ops = paint([{ mode: 'reveal', kind: 'poly', points: triangle }]);
    const pathOps = ops.filter((o) => ['moveTo', 'lineTo', 'closePath'].includes(o.op));
    expect(pathOps).toEqual([
      { op: 'moveTo', args: [100, 50] },
      { op: 'lineTo', args: [300, 50] },
      { op: 'lineTo', args: [200, 250] },
      { op: 'closePath' },
    ]);
    expect(foggedAt(ops, 200, 100)).toBe(false);
    // Inside the bounding box but outside the triangle.
    expect(foggedAt(ops, 110, 240)).toBe(true);
  });

  it('starts a new path for each shape, so an earlier shape is not filled twice', () => {
    const ops = paint([
      { mode: 'reveal', kind: 'rect', x: 0, y: 0, w: 50, h: 50 },
      { mode: 'hide', kind: 'rect', x: 200, y: 200, w: 50, h: 50 },
    ]);
    expect(ops.filter((o) => o.op === 'beginPath')).toHaveLength(2);
    expect(foggedAt(ops, 25, 25)).toBe(false);
  });

  it('agrees with isRevealed, what the console and token filter use, across the map', () => {
    const shapes: FogShapeLike[] = [
      { mode: 'reveal', kind: 'rect', x: 20, y: 20, w: 200, h: 150 },
      { mode: 'hide', kind: 'poly', points: [60, 40, 180, 60, 120, 140] },
      { mode: 'reveal', kind: 'poly', points: [100, 70, 140, 70, 140, 100, 100, 100] },
      { mode: 'hide', kind: 'rect', x: 180, y: 120, w: 100, h: 100 },
      { mode: 'reveal', kind: 'rect', x: 300, y: 10, w: 80, h: 80 },
    ];
    const ops = paint(shapes);
    const fog = { enabled: true, shapes };
    for (let x = 3; x < W; x += 7) {
      for (let y = 3; y < H; y += 7) {
        expect(foggedAt(ops, x, y), `at ${x},${y}`).toBe(!isRevealed(fog, { x, y }));
      }
    }
  });
});
