import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NPC } from '@trifold/schema';
import { useNavStore } from '../../navigate';
import { useCampaignStore } from '../../stores/campaignStore';
import { useNpcFilterStore } from '../../stores/npcFilterStore';
import { CampaignPage } from './CampaignPage';
import { blankNpc } from './CharacterEditors';

/** Finding NPCs (ADR 0092): the NPCs tab's filter row, its groups and the deep-link rule. */
const npc = (id: string, name: string, extra: Partial<NPC> = {}): NPC => ({
  ...blankNpc(),
  id,
  name,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

const bundle = (npcs: NPC[]) => ({
  campaign: { id: 'here', name: 'Copper Ward', slug: 'here', settings: {} },
  pcs: [],
  encounters: [],
  adventures: [],
  notes: [],
  npcs,
  scenes: [],
  counters: [],
  timers: [],
  pinnedRolls: [],
  sessions: [],
});

/** Ten NPCs: three at the docks, two at the mill, one dead, one hurt, three with no location. */
const town = (): NPC[] => [
  npc('n1', 'Tam Reed', { role: 'Harbourmaster', location: 'Dockside' }),
  npc('n2', 'Wren Hale', { role: 'Smuggler', location: 'dockside' }),
  npc('n3', 'Old Bess', { role: 'Smuggler', location: 'Dockside' }),
  npc('n4', 'Brother Ash', { role: 'Cult leader', location: 'Old Mill' }),
  npc('n5', 'Sister Fen', { role: 'Cultist', location: 'Old Mill', isAlive: false }),
  npc('n6', 'Pell Marsh', { role: 'Guard', hp: { current: 4, max: 11, temp: 0 } }),
  npc('n7', 'Ida Crane', { role: 'Baker' }),
  npc('n8', 'Corwin Vale', { role: 'Guard' }),
  npc('n9', 'Mira Stone', { role: 'Priest', location: 'Chapel' }),
  npc('n10', 'Hob', { role: 'Stablehand', location: 'Chapel' }),
];

async function openNpcs(npcs: NPC[]) {
  vi.mocked(window.trifold.campaigns.current).mockResolvedValue(bundle(npcs) as never);
  useCampaignStore.setState({ current: bundle(npcs) as never, error: null });
  render(<CampaignPage />);
  await userEvent.click(await screen.findByRole('tab', { name: `NPCs (${npcs.length})` }));
}

const rowNames = () =>
  screen.queryAllByTestId('npc-row').map((r) => within(r).getByRole('strong').textContent);

describe('NPCs tab › finding NPCs', () => {
  beforeEach(() => {
    useNpcFilterStore.setState({ byCampaign: {} });
    vi.mocked(window.trifold.campaigns.bundles).mockResolvedValue([]);
  });

  it('has no filter row while the campaign has few NPCs', async () => {
    await openNpcs(town().slice(0, 8));
    expect(screen.queryByRole('group', { name: 'Find NPCs' })).toBeNull();
  });

  it('lists locations from the NPCs, counted once whatever their case, and filters by one', async () => {
    const user = userEvent.setup();
    await openNpcs(town());
    const location = screen.getByRole('combobox', { name: 'Location' });
    expect(
      within(location)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Any location', 'Chapel (2)', 'Dockside (3)', 'Old Mill (2)', 'No location (3)']);
    await user.selectOptions(location, 'Dockside (3)');
    expect(rowNames()).toEqual(['Tam Reed', 'Wren Hale', 'Old Bess']);
    expect(screen.getByRole('status')).toHaveTextContent('3 of 10');

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(rowNames()).toHaveLength(10);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('finds by name, role or location, with the status alongside', async () => {
    const user = userEvent.setup();
    await openNpcs(town());
    await user.type(screen.getByRole('textbox', { name: /find by name/i }), 'guard');
    expect(rowNames()).toEqual(['Pell Marsh', 'Corwin Vale']);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'Hurt');
    expect(rowNames()).toEqual(['Pell Marsh']);
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'Dead');
    expect(rowNames()).toEqual([]);
    expect(screen.getByText('No NPCs match.')).toBeInTheDocument();
  });

  it('groups by location under headings, the NPCs with none last', async () => {
    const user = userEvent.setup();
    await openNpcs(town());
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Group by' }),
      'Group by location',
    );
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Chapel 2',
      'Dockside 3',
      'Old Mill 2',
      'No location 3',
    ]);
    const docks = screen.getByRole('region', { name: 'Dockside' });
    expect(within(docks).getAllByTestId('npc-row')).toHaveLength(3);
    // Grouping hides nothing, so there is nothing to clear.
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  it('keeps the choices when the tab is left and opened again', async () => {
    const user = userEvent.setup();
    await openNpcs(town());
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'Dead');
    await user.click(screen.getByRole('tab', { name: /^Party/ }));
    await user.click(screen.getByRole('tab', { name: 'NPCs (10)' }));
    expect(rowNames()).toEqual(['Sister Fen']);
  });

  it('clears the filters when a deep link lands on an NPC they hide', async () => {
    const user = userEvent.setup();
    await openNpcs(town());
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'Dead');
    expect(rowNames()).toEqual(['Sister Fen']);
    act(() => useNavStore.setState({ pending: { target: { type: 'npc', id: 'n1' }, seq: 1 } }));
    expect(rowNames()).toHaveLength(10);
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('any');
  });
});
