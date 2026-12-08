import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PCCard, Scene } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { CampaignPage } from './CampaignPage';
import { blankPc } from './CharacterEditors';
import { pcLeaves } from './pcLeaving';

/** Characters leaving the campaign, on the GM's side (ADR 0093). */
const pc = (id: string, name: string, extra: Partial<PCCard> = {}): PCCard => ({
  ...blankPc(),
  id,
  name,
  classText: 'Rogue',
  level: 3,
  maxHp: 21,
  ac: 14,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

const scene = {
  id: 's1',
  tokens: [
    { id: 'k1', kind: 'pc', ref: { kind: 'pc', pcId: 'p1', name: 'Pip' } },
    { id: 'k2', kind: 'pc', ref: { kind: 'pc', pcId: 'p2', name: 'Wren' } },
  ],
} as unknown as Scene;

const bundle = (pcs: PCCard[], scenes: Scene[] = []) => ({
  campaign: { id: 'here', name: 'Copper Ward', slug: 'here', settings: {} },
  pcs,
  encounters: [],
  adventures: [],
  notes: [],
  npcs: [],
  scenes,
  counters: [],
  timers: [],
  pinnedRolls: [],
  sessions: [],
});

function openCampaign(pcs: PCCard[], scenes: Scene[] = []) {
  vi.mocked(window.trifold.campaigns.current).mockResolvedValue(bundle(pcs, scenes) as never);
  useCampaignStore.setState({ current: bundle(pcs, scenes) as never, error: null });
}

const saved = () => vi.mocked(window.trifold.pcs.save).mock.calls.map((c) => c[0]);

beforeEach(() => {
  useCombatStore.setState({ encounterId: null, state: null });
  vi.mocked(window.trifold.campaigns.bundles).mockResolvedValue([]);
  vi.mocked(window.trifold.pcs.save).mockImplementation(async (p) => p);
  vi.mocked(window.trifold.scenes.save).mockImplementation(async (s) => s);
});

describe('Party › Remove from the campaign', () => {
  it('takes a player’s character out, keeps the card under Left the campaign, and brings it back', async () => {
    const user = userEvent.setup();
    openCampaign([pc('p1', 'Pip', { character: 'K1' }), pc('p2', 'Wren')]);
    render(<CampaignPage />);
    // Only a player's character, whose card knows it, is removed this way.
    expect(screen.queryByRole('button', { name: 'Remove Wren from the campaign' })).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Remove Pip from the campaign' }));
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(saved()).toHaveLength(1));
    expect(saved()[0]).toMatchObject({ id: 'p1', left: { by: 'gm', at: expect.any(String) } });

    const left = await screen.findByRole('region', { name: 'Left the campaign' });
    expect(within(left).getByTestId('left-pc-row')).toHaveTextContent('PipRemoved by you');
    expect(screen.getAllByTestId('pc-row')).toHaveLength(1);
    expect(screen.getByRole('tab', { name: 'Party (1)' })).toBeInTheDocument();

    await user.click(within(left).getByRole('button', { name: 'Bring Pip back' }));
    await waitFor(() => expect(saved()).toHaveLength(2));
    expect(saved()[1]).not.toHaveProperty('left');
    await waitFor(() => expect(screen.getAllByTestId('pc-row')).toHaveLength(2));
    expect(screen.queryByRole('region', { name: 'Left the campaign' })).toBeNull();
  });
});

describe('pcLeaves', () => {
  it('takes the card off every map before marking it as having left', async () => {
    openCampaign([pc('p1', 'Pip', { character: 'K1' }), pc('p2', 'Wren')], [scene]);
    await pcLeaves('p1', 'player');
    const scenes = vi.mocked(window.trifold.scenes.save).mock.calls.map((c) => c[0]);
    expect(scenes).toHaveLength(1);
    expect(scenes[0]!.tokens.map((t) => t.id)).toEqual(['k2']);
    expect(saved()).toEqual([
      expect.objectContaining({ id: 'p1', left: { by: 'player', at: expect.any(String) } }),
    ]);
    // Gone already: nothing more to do.
    await pcLeaves('p1', 'gm');
    expect(saved()).toHaveLength(1);
  });
});
