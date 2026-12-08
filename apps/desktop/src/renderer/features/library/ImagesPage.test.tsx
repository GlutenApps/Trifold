import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle, CompendiumRow } from '@trifold/api';
import { useArtStore } from '../../stores/artStore';
import { useIconStore } from '../../stores/iconStore';
import { ImagesPage } from './ImagesPage';

/** Library › Images (ADR 0033). */
const row = (key: string, name: string, type: string) =>
  ({ id: key, key, displayName: name, type, sourceName: 'SRD 5.2' }) as CompendiumRow;

describe('ImagesPage', () => {
  beforeEach(() => {
    useArtStore.setState({
      byKey: {
        'monster:owlbear': {
          kind: 'monster',
          key: 'owlbear',
          path: 'art/monster/owlbear.png',
          version: 1,
        },
      },
      error: null,
    });
    useIconStore.setState({
      tables: {
        creatureType: { fey: 'fairy', monstrosity: 'spiked-tentacle' },
        typeTags: { goblinoid: 'goblin-head' },
        nameKeywords: { goblin: 'goblin-head' },
        roleKeywords: { warrior: 'swordman' },
        synonyms: {},
      },
      available: new Set(['goblin-head', 'fairy', 'spiked-tentacle', 'swordman']),
      loaded: true,
    });
    vi.mocked(window.trifold.compendium.search).mockResolvedValue({
      rows: [
        row('goblin warrior', 'Goblin Warrior', 'fey'),
        row('owlbear', 'Owlbear', 'monstrosity'),
      ],
      total: 2,
      tookMs: 0,
    });
    vi.mocked(window.trifold.campaigns.bundles).mockResolvedValue([
      {
        campaign: { id: 'c1', name: 'Silt Springs', slug: 'silt' },
        pcs: [{ id: 'pc1', name: 'Thora', portrait: 'tokens/thora.png' }],
        npcs: [{ id: 'n1', name: 'Captain Vex' }],
      } as unknown as CampaignBundle,
    ]);
  });

  it('lists creatures, PCs and NPCs with their art, and filters to those that need it', async () => {
    render(<ImagesPage />);
    await waitFor(() => expect(screen.getAllByTestId('images-row')).toHaveLength(4));
    expect(screen.getByTestId('images-missing')).toHaveTextContent('2 still need art');
    await userEvent.click(screen.getByLabelText('Needs art'));
    expect(
      screen.getAllByTestId('images-row').map((r) => within(r).getByRole('strong').textContent),
    ).toEqual(['Captain Vex', 'Goblin Warrior']);
    await userEvent.click(screen.getByRole('button', { name: 'Add art for Goblin Warrior' }));
    expect(window.trifold.art.setCreature).toHaveBeenCalledWith(
      'monster',
      'goblin warrior',
      undefined,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add art for Captain Vex' }));
    expect(window.trifold.art.setCharacter).toHaveBeenCalledWith('c1', 'npc', 'n1');
  });

  it('shows a creature without art as its token, and marks and filters generic icons', async () => {
    vi.mocked(window.trifold.compendium.search).mockResolvedValue({
      rows: [
        row('goblin warrior', 'Goblin Warrior', 'fey'),
        row('owlbear', 'Owlbear', 'monstrosity'),
        row('mire lurcher', 'Mire Lurcher', 'monstrosity'),
        { ...row('thornback raider', 'Thornback Raider', 'humanoid'), subtype: 'goblinoid' },
      ],
      total: 4,
      tookMs: 0,
    });
    render(<ImagesPage />);
    await waitFor(() => expect(screen.getAllByTestId('images-row')).toHaveLength(6));
    const rowOf = (name: string) =>
      screen
        .getAllByTestId('images-row')
        .find((r) => within(r).getByRole('strong').textContent === name)!;

    // No art: the token as the map draws it, the glyph on a disc.
    const goblin = rowOf('Goblin Warrior');
    expect(within(goblin).getByTestId('images-token')).toBeInTheDocument();
    expect(within(goblin).getByTestId('token-glyph').getAttribute('style')).toContain(
      'goblin-head',
    );
    expect(within(goblin).queryByText('Generic icon')).toBeNull();
    // The type's tag picks the glyph when the name says nothing.
    const raider = rowOf('Thornback Raider');
    expect(within(raider).getByTestId('token-glyph').getAttribute('style')).toContain(
      'goblin-head',
    );
    expect(within(raider).queryByText('Generic icon')).toBeNull();
    // Art wins over the token.
    const owlbear = rowOf('Owlbear');
    expect(within(owlbear).getByTestId('art-thumb')).toBeInTheDocument();
    expect(within(owlbear).queryByTestId('images-token')).toBeNull();
    // Only the creature type matched: the generic icon, marked.
    const lurcher = rowOf('Mire Lurcher');
    expect(within(lurcher).getByTestId('token-glyph').getAttribute('style')).toContain(
      'spiked-tentacle',
    );
    expect(within(lurcher).getByText('Generic icon')).toBeInTheDocument();
    // PCs show their portrait or nothing; an NPC without a stat block has no token preview.
    expect(within(rowOf('Captain Vex')).queryByTestId('images-token')).toBeNull();

    await userEvent.click(screen.getByLabelText('Generic icon'));
    expect(
      screen.getAllByTestId('images-row').map((r) => within(r).getByRole('strong').textContent),
    ).toEqual(['Mire Lurcher']);
  });

  it("shows an NPC's token from its stat block when neither has art", async () => {
    vi.mocked(window.trifold.campaigns.bundles).mockResolvedValue([
      {
        campaign: { id: 'c1', name: 'Silt Springs', slug: 'silt' },
        pcs: [],
        npcs: [
          {
            id: 'n2',
            name: 'Old Brannoc',
            recordRef: { recordId: 'r1', sourceId: 's', key: 'mire lurcher', edition: '2024' },
          },
        ],
      } as unknown as CampaignBundle,
    ]);
    vi.mocked(window.trifold.compendium.search).mockResolvedValue({
      rows: [row('mire lurcher', 'Mire Lurcher', 'monstrosity')],
      total: 1,
      tookMs: 0,
    });
    render(<ImagesPage />);
    await waitFor(() => expect(screen.getAllByTestId('images-row')).toHaveLength(2));
    const npc = screen
      .getAllByTestId('images-row')
      .find((r) => within(r).getByRole('strong').textContent === 'Old Brannoc')!;
    expect(within(npc).getByTestId('images-token')).toBeInTheDocument();
    expect(within(npc).getByText('Generic icon')).toBeInTheDocument();
    expect(npc).toHaveTextContent('from its stat block');
  });

  it('adds art from a folder after showing the matches and misses', async () => {
    vi.mocked(window.trifold.art.chooseFolder).mockResolvedValue([
      { path: '/art/goblin-warrior.png', name: 'goblin-warrior' },
      { path: '/art/owlbear.png', name: 'owlbear' },
      { path: '/art/mystery-beast.png', name: 'mystery-beast' },
    ]);
    render(<ImagesPage />);
    await waitFor(() => expect(screen.getAllByTestId('images-row')).toHaveLength(4));
    await userEvent.click(screen.getByRole('button', { name: 'Add from folder…' }));
    const preview = screen.getByRole('group', { name: 'Add from folder' });
    expect(preview).toHaveTextContent('2 matches · 1 not matched');
    expect(preview).toHaveTextContent('has art, kept');
    // The owlbear already has art, so only the goblin is added unless the DM asks.
    await userEvent.click(within(preview).getByRole('button', { name: 'Add 1' }));
    await waitFor(() =>
      expect(window.trifold.art.setCreature).toHaveBeenCalledWith(
        'monster',
        'goblin warrior',
        '/art/goblin-warrior.png',
      ),
    );
    expect(window.trifold.art.setCreature).toHaveBeenCalledTimes(1);
  });
});
