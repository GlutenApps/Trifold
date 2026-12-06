import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ClientMap, TableOverlays } from '@trifold/api';
import { TableStage, tvOverlays } from './TableStage';

const overlays: TableOverlays = {
  sceneTitle: 'Old mill',
  healthBars: false,
  timer: null,
  counters: [],
};

const map: ClientMap = {
  id: 's1',
  title: 'Old mill',
  width: 700,
  height: 700,
  backdrop: 'parchment',
  hasImage: false,
  grid: { cellPx: 70, offsetX: 0, offsetY: 0, color: '#000000', opacity: 0.3, visible: true },
  fog: null,
  tokenStyle: 'plain',
  tokens: [],
};

const mapProps = { selectedTokenId: null, onSelectToken: () => undefined };
const overlay = <span data-testid="host-overlay">over</span>;

describe('tvOverlays', () => {
  it('gives the overlays the TV shows', () => {
    expect(tvOverlays({ overlays })).toBe(overlays);
    expect(
      tvOverlays({
        overlays,
        screen: { kind: 'title', id: 's1', title: 'Greyford', backdrop: 'dark' },
      }),
    ).toBe(overlays);
  });

  it('gives none without any, or under the break screen', () => {
    expect(tvOverlays({})).toBeNull();
    expect(tvOverlays({ overlays, screen: { kind: 'break', title: 'Back in' } })).toBeNull();
  });
});

describe('TableStage', () => {
  it('says it is waiting while the GM is not live, with the overlay before the line', () => {
    const { container } = render(
      <TableStage view={{ map: null, live: false }} map={mapProps} overlay={overlay} />,
    );
    const waiting = screen.getByTestId('pc-waiting');
    expect(waiting).toHaveTextContent('Waiting for the GM to go live.');
    expect(container.firstElementChild).toHaveClass('pc-map', 'pc-center');
    expect(waiting.previousElementSibling).toBe(screen.getByTestId('host-overlay'));
  });

  it('says so when the GM is live with nothing on the TV', () => {
    render(<TableStage view={{ map: null, live: true }} map={mapProps} overlay={overlay} />);
    expect(screen.getByTestId('pc-waiting')).toHaveTextContent('Nothing on the TV right now.');
  });

  it('shows the screen of the TV with the overlay after it', () => {
    const { container } = render(
      <TableStage
        view={{ map: null, live: true, screen: { kind: 'break', title: 'Back in' } }}
        map={mapProps}
        overlay={overlay}
      />,
    );
    expect(container.firstElementChild).toHaveClass('pc-map', 'pc-screen-wrap');
    expect(screen.getByTestId('pc-break')).toBeInTheDocument();
    expect(container.firstElementChild!.lastElementChild).toBe(screen.getByTestId('host-overlay'));
    expect(screen.queryByTestId('pc-waiting')).toBeNull();
  });

  it('shows the map, with the overlay on it', () => {
    render(<TableStage view={{ map, live: true }} map={mapProps} overlay={overlay} />);
    expect(screen.getByTestId('host-overlay')).toBeInTheDocument();
    expect(screen.queryByTestId('pc-waiting')).toBeNull();
    expect(screen.queryByTestId('pc-break')).toBeNull();
  });

  it('puts the break screen over a live map', () => {
    render(
      <TableStage
        view={{ map, live: true, screen: { kind: 'break', title: 'Back in' } }}
        map={mapProps}
        overlay={overlay}
      />,
    );
    expect(screen.getByTestId('pc-break')).toBeInTheDocument();
  });
});
