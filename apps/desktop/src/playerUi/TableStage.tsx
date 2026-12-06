import type { ComponentProps, ReactNode } from 'react';
import type { ClientView, TableOverlays } from '@trifold/api';
import { MapView } from './MapView';
import { ScreenView } from './ScreenView';

/**
 * What the table shows a player, the same on the phone page and in the player console: the map,
 * else the TV's title, image or break screen, else a line saying there is nothing to show. Each
 * host says how its map behaves and what floats over the stage.
 */

type Shown = Pick<ClientView, 'map' | 'screen' | 'overlays' | 'live'>;

/** The break screen covers everything on the TV, a live map included, so it does here too. */
const onBreak = (view: Pick<Shown, 'screen'>) => view.screen?.kind === 'break';

/** What the TV shows over the scene (ADR 0046), under the break screen like on the TV. */
export function tvOverlays(view: Pick<Shown, 'screen' | 'overlays'>): TableOverlays | null {
  return view.overlays && !onBreak(view) ? view.overlays : null;
}

export function TableStage({
  view,
  map,
  overlay,
}: {
  view: Shown;
  /** How the host's map behaves: selection, moving, framing. */
  map: Omit<ComponentProps<typeof MapView>, 'map' | 'overlay'>;
  /** Cards and banners floating over the stage, whichever it is. */
  overlay: ReactNode;
}) {
  if (view.map && !onBreak(view)) {
    return <MapView {...map} map={view.map} overlay={overlay} />;
  }
  if (view.screen) {
    return (
      <div className="pc-map pc-screen-wrap">
        <ScreenView screen={view.screen} />
        {overlay}
      </div>
    );
  }
  return (
    <div className="pc-map pc-center">
      {overlay}
      <p className="pc-hint" data-testid="pc-waiting">
        {view.live ? 'Nothing on the TV right now.' : 'Waiting for the GM to go live.'}
      </p>
    </div>
  );
}
