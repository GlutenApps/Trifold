import type { PlayerCamera } from '@trifold/schema';

/**
 * Mirror my view (ADR 0097): the player camera follows the GM's view of the map. The GM's camera
 * is a screen offset and scale over a container; the player camera stores a centre and a zoom
 * (1 = the whole map's width), which the TV frames at its own aspect.
 */

/** The GM's map camera: the map's top-left on screen, and screen pixels per map pixel. */
export interface DmCamera {
  x: number;
  y: number;
  zoom: number;
}

interface Box {
  width: number;
  height: number;
}

/**
 * The player camera that shows everything the GM sees: centred on the middle of the GM's view,
 * as wide as it is, or wider when the GM's view is taller than the TV's shape.
 */
export function viewCamera(
  cam: DmCamera,
  container: Box,
  map: Box,
  aspect: number,
): Pick<PlayerCamera, 'x' | 'y' | 'zoom'> {
  const width = Math.max(container.width, container.height * aspect) / cam.zoom;
  return {
    x: (container.width / 2 - cam.x) / cam.zoom,
    y: (container.height / 2 - cam.y) / cam.zoom,
    zoom: map.width / width,
  };
}

/**
 * The GM camera whose view `viewCamera` reads back as `view`: where the GM's map opens on a scene
 * the TV mirrors, so opening it does not move the TV.
 */
export function cameraForView(
  view: Pick<PlayerCamera, 'x' | 'y' | 'zoom'>,
  container: Box,
  map: Box,
  aspect: number,
): DmCamera {
  const width = map.width / view.zoom;
  const zoom = Math.max(container.width, container.height * aspect) / width;
  return {
    x: container.width / 2 - view.x * zoom,
    y: container.height / 2 - view.y * zoom,
    zoom,
  };
}

/** Whether two stored views differ by less than a pixel and a thousandth of zoom. */
export function sameView(
  a: Pick<PlayerCamera, 'x' | 'y' | 'zoom'>,
  b: Pick<PlayerCamera, 'x' | 'y' | 'zoom'>,
): boolean {
  return (
    Math.abs(a.x - b.x) < 0.5 &&
    Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.zoom - b.zoom) < Math.max(a.zoom, b.zoom) * 1e-3
  );
}
