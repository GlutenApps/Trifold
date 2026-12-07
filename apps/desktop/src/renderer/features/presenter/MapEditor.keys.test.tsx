import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import type { Scene, Token } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { MapEditor } from './MapEditor';
import type * as Platform from '../../platform';

// Key names come from hk(), so a Mac shows its own symbols: mark what passes through it.
vi.mock('../../platform', async (importOriginal) => ({
  ...(await importOriginal<typeof Platform>()),
  hk: (combo: string) => `<${combo}>`,
}));

const now = '2026-09-28T00:00:00.000Z';
const lantern: Token = {
  id: 'lantern',
  kind: 'marker',
  ref: { kind: 'custom', name: 'Lamplighter' },
  label: 'Lamplighter',
  x: 1,
  y: 1,
  footprint: 1,
  role: 'neutral',
  hidden: false,
  nameMasked: false,
  dead: false,
};
const yard: Scene = {
  schemaVersion: 1,
  id: 's1',
  kind: 'blankGrid',
  title: 'Lamp yard',
  subtitle: '',
  showTitleOverride: null,
  parentId: null,
  order: 0,
  notes: '',
  blank: { cols: 10, rows: 8 },
  tokens: [lantern],
  entryMarkers: [],
  playerCamera: { mode: 'fitMap', x: 0, y: 0, zoom: 1 },
  createdAt: now,
  updatedAt: now,
};

function Harness() {
  const [scene, setScene] = useState(yard);
  return <MapEditor scene={scene} slug="lamp-yard" onChange={setScene} />;
}

describe('MapEditor: key names in its hints', () => {
  beforeEach(() => {
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [],
        scenes: [yard],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
  });

  it('writes Alt, Shift, Delete and Enter through hk()', async () => {
    render(<Harness />);
    expect(screen.getByText(/Drag tokens \(<Alt> for free placement\)/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place marker token' }));
    expect(screen.getByRole('status')).toHaveTextContent('(<Shift> keeps placing)');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await userEvent.click(screen.getByRole('button', { name: 'Fog of war' }));
    const fog = screen.getByRole('toolbar', { name: 'Fog tools' });
    expect(within(fog).getByRole('status')).toHaveTextContent('(<Alt> draws freely)');
    await userEvent.click(within(fog).getByRole('button', { name: 'Polygon' }));
    await userEvent.click(screen.getByTestId('map-canvas'));
    expect(within(fog).getByRole('status')).toHaveTextContent(
      'press <Enter> to finish; <Backspace> undoes a corner',
    );
    await userEvent.click(within(fog).getByRole('button', { name: 'Done' }));

    await userEvent.click(screen.getAllByTestId('console-token')[0]!);
    expect(screen.getByRole('button', { name: 'Remove token' })).toHaveAttribute(
      'title',
      'Remove token from the map (<Delete> or <Backspace>)',
    );
  });
});
