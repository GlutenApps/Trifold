import { describe, expect, it } from 'vitest';
import { cameraForView, sameView, viewCamera } from './mirrorView';

const map = { width: 2000, height: 1000 };

describe('Mirror my view (ADR 0097)', () => {
  it('stores the GM’s view as a centre and a zoom, as wide as the GM sees', () => {
    // The GM sees map pixels 100–900 across, at half scale, in an 400 × 225 (16:9) box.
    const view = viewCamera(
      { x: -50, y: -25, zoom: 0.5 },
      { width: 400, height: 225 },
      map,
      16 / 9,
    );
    expect(view).toEqual({ x: 500, y: 275, zoom: 2.5 });
  });

  it('widens the view of a tall box to the TV’s shape, so the TV still shows all of it', () => {
    const view = viewCamera({ x: 0, y: 0, zoom: 1 }, { width: 400, height: 400 }, map, 2);
    expect(view.zoom).toBe(2000 / 800);
  });

  it('places the GM camera back on a stored view exactly', () => {
    const box = { width: 640, height: 500 };
    const view = { x: 812, y: 333, zoom: 1.7 };
    const cam = cameraForView(view, box, map, 16 / 9);
    expect(sameView(viewCamera(cam, box, map, 16 / 9), view)).toBe(true);
    expect(sameView(view, { ...view, x: view.x + 2 })).toBe(false);
  });
});
