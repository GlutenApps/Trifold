import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignBundle } from '@trifold/api';
import type { Combatant, Encounter, NPC, PCCard, Scene, Token } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { usePresenterStore } from '../../stores/presenterStore';
import { useArtStore } from '../../stores/artStore';
import { MapEditor } from './MapEditor';
import { blankPc } from '../campaign/CharacterEditors';

const now = '2026-09-28T00:00:00.000Z';

const ambush: Encounter = {
  schemaVersion: 2,
  id: 'e1',
  name: 'Bridge ambush',
  combatants: [
    {
      id: 't1',
      ref: { kind: 'custom', name: 'Bandit' },
      quantity: 2,
      role: 'enemy',
      hidden: false,
      cache: { xp: 25, cr: '1/8', type: 'humanoid', hp: 11, ac: 12 },
    },
  ],
  notes: '',
  state: null,
  results: [],
  createdAt: now,
  updatedAt: now,
};

const wolf: Token = {
  id: 'wolf',
  kind: 'creature',
  ref: { kind: 'custom', name: 'Wolf' },
  label: 'Wolf',
  x: 1,
  y: 1,
  footprint: 1,
  role: 'enemy',
  hidden: false,
  nameMasked: true,
  dead: false,
};

const blank: Scene = {
  schemaVersion: 2,
  id: 's1',
  kind: 'blankGrid',
  title: 'Old bridge',
  subtitle: '',
  showTitleOverride: null,
  parentId: null,
  order: 0,
  notes: '',
  blank: { cols: 20, rows: 12 },
  tokens: [wolf],
  entryMarkers: [],
  playerCamera: { mode: 'fitMap', x: 0, y: 0, zoom: 1 },
  createdAt: now,
  updatedAt: now,
};

let latest: Scene = blank;
/** Shows another scene in the one editor, as the TV tab's scene picker does. */
let showScene: (scene: Scene) => void = () => undefined;
function Harness({ initial = blank }: { initial?: Scene }) {
  const [scene, setScene] = useState(initial);
  latest = scene;
  showScene = setScene;
  return (
    <MapEditor
      scene={scene}
      slug="sunken-keep"
      onChange={(next) => {
        latest = next;
        setScene(next);
      }}
    />
  );
}

describe('MapEditor: place encounter', () => {
  beforeEach(() => {
    latest = blank;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        encounters: [ambush],
        scenes: [blank],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
  });

  it('drops hidden tokens, links the encounter, and starts it with the loose tokens too', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Place encounter…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place Bridge ambush' }));

    await waitFor(() => expect(latest.encounterId).toBe('e1'));
    const placed = latest.tokens.filter((t) => t.id !== 'wolf');
    expect(placed.map((t) => t.label)).toEqual(['Bandit 1', 'Bandit 2']);
    expect(placed.every((t) => t.hidden && t.maskedLabel === 'Humanoid')).toBe(true);
    expect(new Set(placed.map((t) => `${t.x},${t.y}`)).size).toBe(2);
    const linked = useCampaignStore.getState().current!.encounters[0]!;
    expect(linked.sceneId).toBe('s1');
    expect(linked.combatants[0]!.tokenIds).toEqual(placed.map((t) => t.id));

    await userEvent.click(screen.getByRole('button', { name: 'Reveal creatures (2)' }));
    expect(latest.tokens.every((t) => !t.hidden)).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Start linked encounter' }));
    await waitFor(() => expect(useCombatStore.getState().encounterId).toBe('e1'));
    const fighters = useCombatStore.getState().state!.combatants;
    expect(fighters.map((c) => c.tokenId).sort()).toEqual(
      [...placed.map((t) => t.id), 'wolf'].sort(),
    );
  });

  it('brings the party on the map into a linked encounter, and nobody who is elsewhere', async () => {
    const party: PCCard[] = [
      { ...blankPc(), id: 'p1', name: 'Thora', maxHp: 30 },
      { ...blankPc(), id: 'p2', name: 'Bram', maxHp: 20 },
    ];
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: party,
        encounters: [{ ...ambush, sceneId: 's1' }],
        scenes: [blank],
      } as unknown as CampaignBundle,
    });
    const thora: Token = {
      id: 'tok-thora',
      kind: 'pc',
      ref: { kind: 'pc', pcId: 'p1', name: 'Thora' },
      label: 'Thora',
      x: 1,
      y: 1,
      footprint: 1,
      role: 'ally',
      hidden: false,
      nameMasked: false,
      dead: false,
    };
    render(<Harness initial={{ ...blank, encounterId: 'e1', tokens: [wolf, thora] }} />);
    await userEvent.click(screen.getByRole('button', { name: 'Start linked encounter' }));
    await waitFor(() => expect(useCombatStore.getState().encounterId).toBe('e1'));
    const pcs = useCombatStore
      .getState()
      .state!.combatants.filter((c) => c.ref.kind === 'pc')
      .map((c) => [c.name, c.tokenId]);
    expect(pcs).toEqual([['Thora', 'tok-thora']]);
  });
});

describe('MapEditor: a compendium that cannot be read', () => {
  const ref = {
    kind: 'record' as const,
    ref: { recordId: 'r1', sourceId: 'srd-2024', key: 'wolf', edition: '2024' as const },
    name: 'Wolf',
  };
  const withRecordToken: Scene = { ...blank, tokens: [{ ...wolf, ref }] };
  const wolves: Encounter = {
    ...ambush,
    combatants: [{ ...ambush.combatants[0]!, ref, quantity: 1 }],
  };

  beforeEach(() => {
    latest = withRecordToken;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        encounters: [wolves],
        scenes: [withRecordToken],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
    vi.mocked(window.trifold.compendium.get).mockRejectedValue(new Error('index closed'));
  });
  afterEach(() => {
    vi.mocked(window.trifold.compendium.get).mockReset();
    vi.mocked(window.trifold.compendium.search).mockReset();
  });

  it('says so when Start combat cannot read a token’s creature', async () => {
    render(<Harness initial={withRecordToken} />);
    await userEvent.click(screen.getByRole('button', { name: 'Start combat from tokens' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('index closed');
    expect(useCombatStore.getState().encounterId).toBeNull();
  });

  it('says so when Place encounter cannot read a creature', async () => {
    render(<Harness initial={withRecordToken} />);
    await userEvent.click(screen.getByRole('button', { name: 'Place encounter…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place Bridge ambush' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('index closed');
    expect(latest.encounterId).toBeUndefined();
  });

  it('says so when the creature search fails', async () => {
    vi.mocked(window.trifold.compendium.search).mockRejectedValue(new Error('index closed'));
    render(<Harness initial={withRecordToken} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    await userEvent.type(screen.getByLabelText('Find creature to place'), 'wol');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not search the compendium: index closed',
    );
  });
});

describe('MapEditor: tools and selection', () => {
  const pc = (id: string, name: string) => ({ id, name }) as unknown as PCCard;

  beforeEach(() => {
    latest = blank;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [pc('p1', 'Thora'), pc('p2', 'Bram')],
        encounters: [],
        scenes: [blank],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
  });

  it('places one player character, and placing them again moves them', async () => {
    render(<Harness />);
    const canvas = screen.getByTestId('map-canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Add player characters' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place Bram' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.click(canvas);
    const pcs = () => latest.tokens.filter((t) => t.kind === 'pc');
    expect(pcs().map((t) => t.label)).toEqual(['Bram']);
    expect(screen.getByTestId('token-inspector')).toHaveTextContent('Player character');
    // Party members are offered to players by default (ADR 0043).
    expect(screen.getByRole('button', { name: 'Players can claim Bram' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await userEvent.click(screen.getByRole('button', { name: 'Add player characters' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move Bram' }));
    await userEvent.click(canvas);
    expect(pcs()).toHaveLength(1);

    await userEvent.click(screen.getByRole('button', { name: 'Remove party' }));
    expect(pcs()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Remove party' })).toBeDisabled();
  });

  it('zooms Fit tokens and Follow active from the camera pop-up, and nothing else (ADR 0097)', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Camera' }));
    const pop = screen.getByRole('dialog', { name: 'Player camera' });
    // Fit map frames the whole map: no zoom.
    expect(within(pop).queryByRole('group', { name: 'Camera zoom' })).toBeNull();
    await userEvent.click(within(pop).getByRole('button', { name: 'Fit tokens' }));
    const zoom = within(pop).getByRole('group', { name: 'Camera zoom' });
    expect(within(zoom).getByRole('button', { name: 'Zoom 100%, reset' })).toBeDisabled();
    await userEvent.click(within(zoom).getByRole('button', { name: 'Zoom in' }));
    await userEvent.click(within(zoom).getByRole('button', { name: 'Zoom in' }));
    expect(latest.playerCamera).toMatchObject({ mode: 'fitTokens', fitZoom: 1.5 });
    await userEvent.click(within(pop).getByRole('button', { name: 'Follow active' }));
    // One zoom for both modes.
    await userEvent.click(within(zoom).getByRole('button', { name: 'Zoom 150%, reset' }));
    expect(latest.playerCamera).toMatchObject({ mode: 'follow', fitZoom: 1 });
    for (let i = 0; i < 4; i += 1) {
      await userEvent.click(within(zoom).getByRole('button', { name: 'Zoom out' }));
    }
    expect(latest.playerCamera.fitZoom).toBe(0.5);
    expect(within(zoom).getByRole('button', { name: 'Zoom out' })).toBeDisabled();
  });

  describe('Mirror my view (ADR 0097)', () => {
    const box = (width: number, height: number) => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(height);
    };
    afterEach(() => vi.restoreAllMocks());

    it('has the TV follow the GM’s view as they zoom the map', async () => {
      box(800, 450);
      render(<Harness />);
      await userEvent.click(screen.getByRole('button', { name: 'Camera' }));
      const pop = screen.getByRole('dialog', { name: 'Player camera' });
      await userEvent.click(within(pop).getByRole('button', { name: 'Mirror my view' }));
      expect(within(pop).getByText(/The TV moves with your view/)).toBeInTheDocument();
      expect(latest.playerCamera.mode).toBe('manual');
      const before = latest.playerCamera.zoom;
      fireEvent.wheel(screen.getByTestId('map-canvas'), { deltaY: -100, clientX: 0, clientY: 0 });
      await waitFor(() => expect(latest.playerCamera.zoom).toBeGreaterThan(before * 1.1));
      expect(latest.playerCamera.mode).toBe('manual');
    });

    it('opens a mirrored scene on the view the TV shows, without moving it', async () => {
      box(800, 450);
      const mirrored: Scene = {
        ...blank,
        playerCamera: { mode: 'manual', x: 300, y: 200, zoom: 2 },
      };
      render(<Harness initial={mirrored} />);
      await new Promise((r) => setTimeout(r, 200));
      expect(latest.playerCamera).toEqual(mirrored.playerCamera);
    });
  });

  it('keeps grid settings in the grid pop-up, which closes on Escape', async () => {
    render(<Harness />);
    expect(screen.queryByLabelText('Cell px')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Grid' }));
    const pop = screen.getByRole('dialog', { name: 'Grid settings' });
    expect(within(pop).getByLabelText('Columns')).toHaveValue(20);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('aligns the grid from a block of cells and previews the block between the clicks', async () => {
    const { container } = render(<Harness />);
    const canvas = screen.getByTestId('map-canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Grid' }));
    const pop = screen.getByRole('dialog', { name: 'Grid settings' });
    const cells = within(pop).getByLabelText('Cells across');
    expect(cells).toHaveValue(1);
    fireEvent.change(cells, { target: { value: '10' } });
    expect(cells).toHaveValue(10);
    await userEvent.click(within(pop).getByRole('button', { name: 'Align grid to map' }));
    expect(screen.getByRole('status')).toHaveTextContent(
      'Click one corner of a block of 10×10 cells',
    );

    // The DM camera is 0.25 zoom at the origin in jsdom, so client px × 4 = map px.
    fireEvent.pointerDown(canvas, { button: 0, clientX: 12, clientY: 12 });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Now click the opposite corner of that block',
    );
    expect(container.querySelector('.align-preview')).toBeNull();
    fireEvent.pointerMove(canvas, { clientX: 62, clientY: 62 });
    const preview = container.querySelector('.align-preview');
    expect(preview).not.toBeNull();
    expect(preview).toHaveAttribute('width', '200');

    fireEvent.pointerDown(canvas, { button: 0, clientX: 112, clientY: 112 });
    expect(latest.grid).toMatchObject({ cellPx: 40, offsetX: 8, offsetY: 8 });
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.querySelector('.align-preview')).toBeNull();
  });
});

describe('MapEditor: placing a campaign NPC', () => {
  const npc = (extra: Partial<NPC>): NPC => ({
    schemaVersion: 2,
    id: 'n1',
    name: 'Mara Venn',
    role: 'Bandit captain',
    location: '',
    notes: '',
    isAlive: true,
    createdAt: now,
    updatedAt: now,
    ...extra,
  });
  const mara = npc({
    recordRef: { recordId: 'r1', sourceId: 's1', key: 'ogre', edition: '2014' },
  });
  const gorm = npc({ id: 'n2', name: 'Gorm Tallow', role: 'Enforcer', isAlive: false });

  beforeEach(() => {
    latest = blank;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [gorm, mara],
        encounters: [],
        scenes: [blank],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
    vi.mocked(window.trifold.compendium.get).mockImplementation(async (id) =>
      id === 'r1'
        ? ({ kind: 'monster', name: 'Ogre', data: { size: 'L', type: 'giant' } } as never)
        : null,
    );
  });

  const npcTokens = () => latest.tokens.filter((t) => t.ref.kind === 'npc');

  it('places an NPC sized and masked from its stat block, neutral, and moves it on a second place', async () => {
    render(<Harness />);
    const canvas = screen.getByTestId('map-canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    const list = screen.getByRole('list', { name: 'Campaign NPCs' });
    await userEvent.click(within(list).getByRole('button', { name: 'Place Mara Venn' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(canvas);

    expect(npcTokens()).toHaveLength(1);
    const placed = npcTokens()[0]!;
    expect(placed).toMatchObject({
      kind: 'creature',
      ref: { kind: 'npc', npcId: 'n1', name: 'Mara Venn' },
      label: 'Mara Venn',
      maskedLabel: 'Giant',
      footprint: 2,
      role: 'neutral',
      nameMasked: true,
      dead: false,
    });

    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    await userEvent.click(screen.getByRole('button', { name: 'Move Mara Venn' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(canvas);
    expect(npcTokens().map((t) => t.id)).toEqual([placed.id]);
  });

  it('places an NPC without a stat block as a one-cell creature, dead when the NPC is', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place Gorm Tallow' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByTestId('map-canvas'));
    expect(npcTokens()[0]).toMatchObject({
      label: 'Gorm Tallow',
      maskedLabel: 'Creature',
      footprint: 1,
      dead: true,
    });
  });
  it('leaves an NPC token without art of its own, so it follows the NPC’s portrait', async () => {
    useCampaignStore.setState({
      current: {
        ...useCampaignStore.getState().current!,
        npcs: [{ ...gorm, portrait: 'portraits/gorm.png' }],
      },
    });
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place Gorm Tallow' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByTestId('map-canvas'));
    expect(npcTokens()).toHaveLength(1);
    expect(npcTokens()[0]).not.toHaveProperty('art');
  });

  it('offers a friendly NPC token to players from the inspector, and not an enemy one', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place Mara Venn' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(screen.getByTestId('map-canvas'));

    const inspector = screen.getByTestId('token-inspector');
    const offer = within(inspector).getByRole('button', { name: 'Players can claim Mara Venn' });
    expect(offer).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(offer);
    expect(window.trifold.npcs.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'n1', playerControllable: true }),
    );

    fireEvent.change(within(inspector).getByRole('combobox', { name: 'Role' }), {
      target: { value: 'enemy' },
    });
    expect(
      within(screen.getByTestId('token-inspector')).queryByRole('button', {
        name: 'Players can claim Mara Venn',
      }),
    ).toBeNull();
  });
});

describe('MapEditor: backgrounds', () => {
  const day = { path: 'images/day.png', displayPath: 'images/day.jpg', width: 1400, height: 1000 };
  const night = { ...day, path: 'images/night.png', displayPath: 'images/night.jpg' };
  const mill: Scene = {
    ...blank,
    kind: 'map',
    title: 'Old mill',
    image: day,
    grid: {
      cellPx: 70,
      offsetX: 0,
      offsetY: 0,
      color: '#000000',
      opacity: 0.3,
      showToPlayers: true,
    },
  };

  beforeEach(() => {
    latest = mill;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        encounters: [],
        scenes: [mill],
      } as unknown as CampaignBundle,
      importSceneImage: async () => night,
    });
    useCombatStore.setState({ encounterId: null, state: null });
  });

  it('adds a background, shows it, and keeps the tokens where they were', async () => {
    render(<Harness initial={mill} />);
    await userEvent.click(screen.getByRole('button', { name: 'Backgrounds' }));
    const pop = screen.getByRole('dialog', { name: 'Backgrounds' });
    expect(within(pop).getByRole('button', { name: 'Showing Original' })).toBeDisabled();

    await userEvent.click(within(pop).getByRole('button', { name: 'Add background…' }));
    await waitFor(() => expect(latest.backgrounds).toHaveLength(2));
    expect(latest.image).toEqual(day);

    const name = within(pop).getByLabelText('Background 2 name');
    fireEvent.change(name, { target: { value: 'Night' } });
    await userEvent.click(within(pop).getByRole('button', { name: 'Show Night' }));
    expect(latest.image).toEqual(night);
    expect(latest.tokens).toEqual(mill.tokens);
    expect(within(pop).getByRole('button', { name: 'Delete Night' })).toBeEnabled();
  });

  it('has no Backgrounds tool on a blank grid', () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Backgrounds' })).toBeNull();
  });
});

describe('MapEditor: replacing a background', () => {
  it('replaces the showing background’s image and keeps its name', async () => {
    const day = {
      path: 'images/day.png',
      displayPath: 'images/day.jpg',
      width: 1400,
      height: 1000,
    };
    const dusk = { ...day, path: 'images/dusk.png', displayPath: 'images/dusk.jpg' };
    const mill: Scene = { ...blank, kind: 'map', title: 'Old mill', image: day };
    latest = mill;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        encounters: [],
        scenes: [mill],
      } as unknown as CampaignBundle,
      importSceneImage: async () => dusk,
    });
    render(<Harness initial={mill} />);
    await userEvent.click(screen.getByRole('button', { name: 'Backgrounds' }));
    await userEvent.click(screen.getByRole('button', { name: 'Replace Original image' }));
    await waitFor(() => expect(latest.image).toEqual(dusk));
    expect(latest.backgrounds).toEqual([{ id: 'original', name: 'Original', image: dusk }]);
  });
});

describe('MapEditor: the fight on the map (ADR 0012)', () => {
  const fighter = (id: string, name: string, extra: Partial<Combatant> = {}): Combatant => ({
    id,
    name,
    maskedName: name,
    revealed: true,
    ref: { kind: 'custom', name },
    role: 'enemy',
    initiative: 10,
    initiativeBonus: 0,
    dexterity: 10,
    hp: { current: 10, max: 10, temp: 0 },
    saves: {},
    damageVulnerabilities: [],
    damageResistances: [],
    damageImmunities: [],
    conditionImmunities: [],
    conditions: [],
    concentrating: null,
    counters: [],
    recharges: [],
    deathSaves: null,
    dead: false,
    hidden: false,
    held: false,
    isLair: false,
    ...extra,
  });
  const goblin: Token = {
    ...wolf,
    id: 'gob',
    ref: { kind: 'custom', name: 'Goblin' },
    label: 'Goblin',
    x: 4,
  };
  const withGoblin: Scene = { ...blank, tokens: [wolf, goblin] };

  beforeEach(() => {
    latest = withGoblin;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [{ ...ambush, sceneId: 's1' }],
        scenes: [withGoblin],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({
      encounterId: 'e1',
      state: {
        round: 1,
        turnIndex: 0,
        combatants: [fighter('b', 'Bandit 1', { tokenId: 'elsewhere' }), fighter('w', 'Wolf')],
        log: [],
        startedAt: now,
      },
    });
  });

  it('ties the matching token on its own, numbers it, and lets a stranger join', async () => {
    render(<Harness initial={withGoblin} />);
    // Wolf finds its token without being asked; the goblin has no one to be.
    await waitFor(() =>
      expect(useCombatStore.getState().state!.combatants[1]!.tokenId).toBe('wolf'),
    );
    expect(screen.getByTestId('token-order')).toHaveTextContent('2');
    // The goblin wears a question mark instead of a place; nothing on the token itself links it.
    expect(screen.getByRole('img', { name: 'Goblin is not in the fight' })).toHaveTextContent('?');
    expect(screen.queryByRole('img', { name: 'Wolf is not in the fight' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /to the fight/ })).not.toBeInTheDocument();
    fireEvent.contextMenu(screen.getAllByTestId('console-token')[1]!);
    await userEvent.click(screen.getByRole('button', { name: 'Link Goblin to the fight' }));
    await waitFor(() =>
      expect(useCombatStore.getState().state!.combatants.map((c) => c.name)).toEqual([
        'Bandit 1',
        'Wolf',
        'Goblin',
      ]),
    );
    expect(useCombatStore.getState().state!.combatants[2]!.tokenId).toBe('gob');
    expect(screen.queryByTestId('token-unlinked')).not.toBeInTheDocument();
  });

  it('links the selected token from the inspector, asking when several fighters could be it', async () => {
    useCombatStore.setState({
      encounterId: 'e1',
      state: {
        round: 1,
        turnIndex: 0,
        combatants: [
          fighter('b', 'Bandit 1', { tokenId: 'elsewhere' }),
          fighter('w1', 'Wolf 1', { ref: { kind: 'custom', name: 'Wolf' } }),
          fighter('w2', 'Wolf 2', { ref: { kind: 'custom', name: 'Wolf' } }),
        ],
        log: [],
        startedAt: now,
      },
    });
    render(<Harness initial={withGoblin} />);
    const tokens = screen.getAllByTestId('console-token');
    // Two wolves could be the one wolf token, so nothing was linked on its own.
    expect(useCombatStore.getState().state!.combatants.every((c) => c.tokenId !== 'wolf')).toBe(
      true,
    );
    fireEvent.contextMenu(tokens[0]!);
    const inspector = screen.getByTestId('token-inspector');
    await userEvent.click(
      within(inspector).getByRole('button', { name: 'Link Wolf to the fight' }),
    );
    const which = within(inspector).getByRole('group', { name: 'Which combatant' });
    expect(which).toHaveTextContent('Which combatant is Wolf?');
    await userEvent.click(within(which).getByRole('button', { name: 'Wolf 2' }));
    expect(useCombatStore.getState().state!.combatants[2]!.tokenId).toBe('wolf');
    expect(within(inspector).queryByRole('group', { name: 'Which combatant' })).toBeNull();
    expect(inspector).toHaveTextContent('In the fight as Wolf 2');
    expect(within(inspector).queryByRole('button', { name: 'Link Wolf to the fight' })).toBeNull();
    expect(within(inspector).getByRole('button', { name: 'Unlink from Wolf 2' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // The same toolbar as the tracker's: hidden and dead go through the fighter, which the
    // map's own copy of the token then follows.
    const hide = within(inspector).getByRole('button', { name: 'Hide from players' });
    expect(hide).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(hide);
    expect(useCombatStore.getState().state!.combatants[2]!.hidden).toBe(true);
    await userEvent.click(within(inspector).getByRole('button', { name: 'Mark dead' }));
    expect(useCombatStore.getState().state!.combatants[2]!.dead).toBe(true);
    await waitFor(() =>
      expect(useCampaignStore.getState().current!.scenes[0]!.tokens[0]).toMatchObject({
        hidden: true,
        dead: true,
      }),
    );
    await userEvent.click(within(inspector).getByRole('button', { name: 'Reveal name' }));
    expect(latest.tokens[0]!.nameMasked).toBe(false);
    expect(within(inspector).getByRole('button', { name: 'Mask name' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // The goblin matches no one, so Link adds it as a newcomer.
    fireEvent.contextMenu(tokens[1]!);
    await userEvent.click(screen.getByRole('button', { name: 'Link Goblin to the fight' }));
    await waitFor(() =>
      expect(useCombatStore.getState().state!.combatants.map((c) => c.name)).toEqual([
        'Bandit 1',
        'Wolf 1',
        'Wolf 2',
        'Goblin',
      ]),
    );
    expect(useCombatStore.getState().state!.combatants[3]!.tokenId).toBe('gob');
  });

  it('hides and kills a token in the fight through its combatant', async () => {
    render(<Harness initial={withGoblin} />);
    await waitFor(() =>
      expect(useCombatStore.getState().state!.combatants[1]!.tokenId).toBe('wolf'),
    );
    const tokens = screen.getAllByTestId('console-token');
    fireEvent.contextMenu(tokens[0]!);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Hide from players' }));
    expect(useCombatStore.getState().state!.combatants[1]!.hidden).toBe(true);
    fireEvent.contextMenu(tokens[0]!);
    expect(screen.getByRole('menuitem', { name: 'Unlink from Wolf' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Mark dead' }));
    expect(useCombatStore.getState().state!.combatants[1]!.dead).toBe(true);
    // The map's own copy of the token followed.
    await waitFor(() =>
      expect(useCampaignStore.getState().current!.scenes[0]!.tokens[0]).toMatchObject({
        hidden: true,
        dead: true,
      }),
    );
  });
});

describe('MapEditor: fog of war (ADR 0029)', () => {
  beforeEach(() => {
    latest = blank;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        encounters: [],
        scenes: [blank],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
  });

  it('reveals whole cells by dragging, hides a polygon, and undoes, hides all and reveals all', async () => {
    render(<Harness />);
    const canvas = screen.getByTestId('map-canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Fog of war' }));
    const tools = screen.getByRole('toolbar', { name: 'Fog tools' });
    expect(within(tools).getByRole('status')).toHaveTextContent('Drag to reveal whole cells');

    // Client px × 4 = map px; 70 px cells: a drag from 40 to 160 covers cells 0–2.
    fireEvent.pointerDown(canvas, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(canvas, { clientX: 40, clientY: 40 });
    expect(screen.getByTestId('fog-draft')).toBeInTheDocument();
    fireEvent.pointerUp(canvas, { clientX: 40, clientY: 40 });
    expect(latest.fog?.enabled).toBe(true);
    expect(latest.fog?.shapes).toEqual([
      expect.objectContaining({ mode: 'reveal', kind: 'rect', x: 0, y: 0, w: 210, h: 210 }),
    ]);
    expect(screen.getByTestId('fog-dm')).toBeInTheDocument();

    // A hiding polygon: three corners, then Enter.
    await userEvent.click(within(tools).getByRole('button', { name: 'Hide' }));
    await userEvent.click(within(tools).getByRole('button', { name: 'Polygon' }));
    for (const [x, y] of [
      [10, 10],
      [30, 10],
      [10, 30],
    ]) {
      fireEvent.pointerDown(canvas, { button: 0, clientX: x, clientY: y });
    }
    fireEvent.keyDown(canvas, { key: 'Enter' });
    expect(latest.fog?.shapes[1]).toMatchObject({
      mode: 'hide',
      kind: 'poly',
      points: [40, 40, 120, 40, 40, 120],
    });

    await userEvent.click(within(tools).getByRole('button', { name: 'Undo fog' }));
    expect(latest.fog?.shapes).toHaveLength(1);
    await userEvent.click(within(tools).getByRole('button', { name: 'Hide all' }));
    expect(latest.fog).toEqual({ enabled: true, shapes: [] });
    await userEvent.click(within(tools).getByRole('button', { name: 'Reveal all' }));
    expect(latest.fog?.shapes).toEqual([expect.objectContaining({ kind: 'all', mode: 'reveal' })]);

    // Fog off keeps the shapes; Done leaves the tools.
    await userEvent.click(within(tools).getByRole('checkbox', { name: 'Fog on' }));
    expect(latest.fog?.enabled).toBe(false);
    expect(latest.fog?.shapes).toHaveLength(1);
    await userEvent.click(within(tools).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('toolbar', { name: 'Fog tools' })).toBeNull();
  });
});

describe('MapEditor: movement ruler (DESIGN.md §6.5)', () => {
  beforeEach(() => {
    latest = blank;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        encounters: [],
        scenes: [blank],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
    // The scene is live, so the ruler mirrors to the TV.
    usePresenterStore.setState((s) => ({
      state: { ...s.state, scene: { kind: 'blankGrid', id: 's1' } as never, ruler: null },
    }));
  });

  it('measures from square to square, shows it on the TV, and Escape clears it', async () => {
    render(<Harness />);
    const canvas = screen.getByTestId('map-canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Ruler' }));
    expect(screen.getByRole('status')).toHaveTextContent('Drag from one square to another');

    // Client px × 4 = map px; 70 px squares. Square (0,0) to square (5,3): 5 squares.
    fireEvent.pointerDown(canvas, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(canvas, { clientX: 95, clientY: 60 });
    fireEvent.pointerUp(canvas, { clientX: 95, clientY: 60 });
    expect(screen.getByTestId('ruler-label')).toHaveTextContent('5 squares · 25 ft');
    expect(screen.getByRole('status')).toHaveTextContent('5 squares · 25 ft');
    await waitFor(() =>
      expect(usePresenterStore.getState().state.ruler).toEqual({
        sceneId: 's1',
        from: { x: 35, y: 35 },
        to: { x: 385, y: 245 },
        squares: 5,
      }),
    );

    fireEvent.keyDown(canvas, { key: 'Escape' });
    expect(screen.queryByTestId('ruler-label')).toBeNull();
    await waitFor(() => expect(usePresenterStore.getState().state.ruler).toBeNull());
    // Still measuring; a second Escape leaves the ruler.
    expect(screen.getByRole('button', { name: 'Ruler' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.keyDown(canvas, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Ruler' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps a measurement that ends under fog off the TV', async () => {
    const fogged: Scene = {
      ...blank,
      fog: {
        enabled: true,
        shapes: [{ id: 'r', mode: 'reveal', kind: 'rect', x: 0, y: 0, w: 140, h: 140 }],
      },
    };
    render(<Harness initial={fogged} />);
    const canvas = screen.getByTestId('map-canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Ruler' }));
    fireEvent.pointerDown(canvas, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerMove(canvas, { clientX: 30, clientY: 5 });
    await waitFor(() => expect(usePresenterStore.getState().state.ruler?.squares).toBe(1));
    fireEvent.pointerMove(canvas, { clientX: 95, clientY: 60 });
    expect(screen.getByTestId('ruler-label')).toHaveTextContent('5 squares');
    await waitFor(() => expect(usePresenterStore.getState().state.ruler).toBeNull());
  });

  it('shows how far a token has moved while it is dragged', () => {
    render(<Harness />);
    const wolfToken = screen.getAllByTestId('console-token')[0]!;
    // The wolf is at square (1,1); drag it 3 squares right and 2 down.
    fireEvent.pointerDown(wolfToken, { button: 0, clientX: 25, clientY: 25 });
    fireEvent.pointerMove(wolfToken, { clientX: 25 + 52.5, clientY: 25 + 35 });
    expect(screen.getByTestId('ruler-label')).toHaveTextContent('3 squares · 15 ft');
    fireEvent.pointerUp(wolfToken);
    expect(screen.queryByTestId('ruler-label')).toBeNull();
  });
});

describe('MapEditor: area shapes (ADR 0050)', () => {
  beforeEach(() => {
    latest = blank;
    useCampaignStore.setState({
      current: {
        campaign: { settings: {} },
        pcs: [],
        encounters: [],
        scenes: [blank],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
    // The scene is live, so the shape mirrors to the TV and phones.
    usePresenterStore.setState((s) => ({
      state: { ...s.state, scene: { kind: 'blankGrid', id: 's1' } as never, area: null },
    }));
  });

  it('draws a cube from its origin, shades its squares, shows it on the TV, and Escape clears it', async () => {
    render(<Harness />);
    const canvas = screen.getByTestId('map-canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Area shapes' }));
    const tools = screen.getByRole('toolbar', { name: 'Area tools' });
    await userEvent.click(within(tools).getByRole('button', { name: 'Cube' }));
    expect(within(tools).getByLabelText('Size in feet')).toHaveValue(10);

    // Client px × 4 = map px; 70 px squares. Origin on the corner (70, 70), aimed right: the
    // 10-ft cube spans x 70–210 and y 0–140, which is 4 whole squares.
    fireEvent.pointerDown(canvas, { button: 0, clientX: 17.5, clientY: 17.5 });
    fireEvent.pointerMove(canvas, { clientX: 52.5, clientY: 17.5 });
    fireEvent.pointerUp(canvas, { clientX: 52.5, clientY: 17.5 });
    expect(screen.getByTestId('area-label')).toHaveTextContent('10-ft cube');
    expect(screen.getByTestId('area-hint')).toHaveTextContent('10-ft cube: 4 squares');
    await waitFor(() =>
      expect(usePresenterStore.getState().state.area).toMatchObject({
        sceneId: 's1',
        label: '10-ft cube',
        squares: expect.arrayContaining([
          { x: 1, y: 0 },
          { x: 2, y: 0 },
          { x: 1, y: 1 },
          { x: 2, y: 1 },
        ]),
      }),
    );
    expect(usePresenterStore.getState().state.area!.squares).toHaveLength(4);

    // A bigger size reshapes the one drawn.
    fireEvent.change(within(tools).getByLabelText('Size in feet'), { target: { value: '20' } });
    expect(screen.getByTestId('area-label')).toHaveTextContent('20-ft cube');

    fireEvent.keyDown(canvas, { key: 'Escape' });
    expect(screen.queryByTestId('area-label')).toBeNull();
    await waitFor(() => expect(usePresenterStore.getState().state.area).toBeNull());
    expect(screen.getByRole('button', { name: 'Area shapes' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.keyDown(canvas, { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Area shapes' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });
  it('takes a size typed digit by digit and clamps it only on leaving the box', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Area shapes' }));
    const tools = screen.getByRole('toolbar', { name: 'Area tools' });
    await userEvent.click(within(tools).getByRole('button', { name: 'Sphere' }));
    const size = within(tools).getByLabelText('Size in feet');
    await userEvent.clear(size);
    await userEvent.type(size, '30');
    await userEvent.tab();
    expect(size).toHaveValue(30);
    await userEvent.clear(size);
    await userEvent.type(size, '100{Enter}');
    expect(size).toHaveValue(100);
    await userEvent.clear(size);
    await userEvent.tab();
    expect(size).toHaveValue(5);
    await userEvent.clear(size);
    await userEvent.type(size, '900');
    await userEvent.tab();
    expect(size).toHaveValue(500);
  });
  it('keeps a shape whose origin is under fog off the TV, though the DM sees it', async () => {
    const fogged: Scene = {
      ...blank,
      fog: {
        enabled: true,
        shapes: [{ id: 'r', mode: 'reveal', kind: 'rect', x: 0, y: 0, w: 140, h: 140 }],
      },
    };
    render(<Harness initial={fogged} />);
    const canvas = screen.getByTestId('map-canvas');
    await userEvent.click(screen.getByRole('button', { name: 'Area shapes' }));
    // Origin on the corner (280, 280), outside the revealed 140 × 140.
    fireEvent.pointerDown(canvas, { button: 0, clientX: 70, clientY: 70 });
    fireEvent.pointerMove(canvas, { clientX: 105, clientY: 70 });
    fireEvent.pointerUp(canvas, { clientX: 105, clientY: 70 });
    expect(screen.getByTestId('area-label')).toHaveTextContent('15-ft cone');
    await waitFor(() => expect(usePresenterStore.getState().state.area ?? null).toBeNull());
  });
});

describe('MapEditor: token art (ADR 0033)', () => {
  const goblin: Token = {
    ...wolf,
    id: 'gob',
    ref: {
      kind: 'record',
      ref: { recordId: 'r1', sourceId: 'srd', key: 'goblin', edition: '2024' },
      name: 'Goblin',
    },
    label: 'Goblin',
  };
  beforeEach(() => {
    latest = blank;
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1', slug: 'keep', settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [],
        scenes: [blank],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
    useArtStore.setState({ byKey: {}, error: null });
  });

  it('asks this token or every one first, then opens the picture, and removes the same way', async () => {
    vi.mocked(window.trifold.art.chooseImage).mockClear();
    render(<Harness initial={{ ...blank, tokens: [goblin] }} />);
    fireEvent.pointerDown(screen.getByTestId('console-token'), { button: 0 });
    fireEvent.pointerUp(screen.getByTestId('console-token'));
    const inspector = screen.getByTestId('token-inspector');
    // No art yet: no Remove.
    expect(within(inspector).queryByRole('button', { name: 'Remove art' })).toBeNull();

    // The question comes before the picture dialog, beside the button.
    await userEvent.click(within(inspector).getByRole('button', { name: 'Set art' }));
    const ask = within(inspector).getByRole('menu', { name: 'Set art for' });
    expect(window.trifold.art.chooseImage).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole('menuitem', { name: 'This token…' }));
    expect(window.trifold.art.chooseImage).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(window.trifold.art.setToken).toHaveBeenCalledWith('/pictures/goblin.png'),
    );
    await waitFor(() => expect(latest.tokens[0]!.art).toBe('tokens/art.png'));
    expect(screen.queryByRole('menu', { name: 'Set art for' })).toBeNull();

    // Every Goblin, from the right-click menu: the question takes the menu's place.
    fireEvent.contextMenu(screen.getByTestId('console-token'));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Set art…' }));
    expect(screen.queryByRole('menuitem', { name: 'Mark dead' })).toBeNull();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Every Goblin…' }));
    await waitFor(() =>
      expect(window.trifold.art.setCreature).toHaveBeenCalledWith(
        'monster',
        'goblin',
        '/pictures/goblin.png',
      ),
    );
    await waitFor(() => expect(latest.tokens[0]!.art).toBeUndefined());

    // Cancel closes the question without opening the picture.
    vi.mocked(window.trifold.art.chooseImage).mockClear();
    await userEvent.click(screen.getByRole('button', { name: 'Set art' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Cancel' }));
    expect(screen.queryByRole('menu', { name: 'Set art for' })).toBeNull();
    expect(window.trifold.art.chooseImage).not.toHaveBeenCalled();

    // Remove from this token only: the Goblin keeps its art, this one shows none.
    await userEvent.click(screen.getByRole('button', { name: 'Remove art' }));
    const removing = screen.getByRole('menu', { name: 'Remove art from' });
    await userEvent.click(within(removing).getByRole('menuitem', { name: 'This token' }));
    await waitFor(() => expect(latest.tokens[0]!.art).toBe(''));
    expect(screen.queryByRole('button', { name: 'Remove art' })).toBeNull();
    expect(window.trifold.art.removeCreature).not.toHaveBeenCalled();
  });
});

describe('MapEditor: markers, the delete keys and changes made while a save waits', () => {
  const lamp: Token = {
    ...wolf,
    id: 'lamp',
    kind: 'marker',
    ref: { kind: 'custom', name: 'Lamplighter' },
    label: 'Lamplighter',
    x: 4,
    nameMasked: false,
  };
  const yard: Scene = { ...blank, tokens: [wolf, lamp] };

  beforeEach(() => {
    latest = yard;
    useCampaignStore.setState({
      current: {
        campaign: { settings: { initiativeMode: 'perGroup' } },
        pcs: [],
        npcs: [],
        encounters: [ambush],
        scenes: [yard],
      } as unknown as CampaignBundle,
    });
    useCombatStore.setState({ encounterId: null, state: null });
  });

  const token = (label: string) =>
    screen.getAllByTestId('console-token')[latest.tokens.findIndex((t) => t.label === label)]!;
  const labels = () => latest.tokens.map((t) => t.label);

  it('offers no Mark dead for a marker, in the menu or the inspector', () => {
    render(<Harness initial={yard} />);
    fireEvent.contextMenu(token('Lamplighter'));
    const menu = screen.getByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: 'Hide from players' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: 'Mark dead' })).toBeNull();
    const inspector = screen.getByTestId('token-inspector');
    expect(within(inspector).queryByRole('button', { name: 'Mark dead' })).toBeNull();

    fireEvent.contextMenu(token('Wolf'));
    expect(screen.getByRole('menuitem', { name: 'Mark dead' })).toBeInTheDocument();
  });

  it('removes the selected token with Backspace as well as Delete', () => {
    render(<Harness initial={yard} />);
    const canvas = screen.getByTestId('map-canvas');
    fireEvent.pointerDown(token('Wolf'), { button: 0 });
    fireEvent.keyDown(canvas, { key: 'Backspace' });
    expect(labels()).toEqual(['Lamplighter']);
    fireEvent.pointerDown(token('Lamplighter'), { button: 0 });
    fireEvent.keyDown(canvas, { key: 'Delete' });
    expect(labels()).toEqual([]);
  });

  it('keeps the selected token when Backspace is typed in the creature search', async () => {
    render(<Harness initial={yard} />);
    fireEvent.pointerDown(token('Wolf'), { button: 0 });
    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    await userEvent.type(
      screen.getByRole('textbox', { name: 'Find creature to place' }),
      'og{Backspace}',
    );
    expect(labels()).toEqual(['Wolf', 'Lamplighter']);
  });

  it('keeps the selected token when Backspace is pressed in fog mode', async () => {
    render(<Harness initial={yard} />);
    const canvas = screen.getByTestId('map-canvas');
    fireEvent.pointerDown(token('Wolf'), { button: 0 });
    await userEvent.click(screen.getByRole('button', { name: 'Fog of war' }));
    fireEvent.keyDown(canvas, { key: 'Backspace' });
    expect(labels()).toEqual(['Wolf', 'Lamplighter']);
  });

  /** A save that waits until the test lets it finish. */
  function holdSaves() {
    let finish = () => {};
    useCampaignStore.setState({
      saveEncounter: (e: Encounter) =>
        new Promise<Encounter | null>((done) => (finish = () => done(e))),
    });
    return () => finish();
  }
  async function placeMarker() {
    await userEvent.click(screen.getByRole('button', { name: 'Add creature or marker' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place marker token' }));
    await userEvent.click(screen.getByTestId('map-canvas'));
  }

  it('keeps a token placed while Place encounter is saving', async () => {
    const finish = holdSaves();
    render(<Harness initial={yard} />);
    await userEvent.click(screen.getByRole('button', { name: 'Place encounter…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place Bridge ambush' }));
    await placeMarker();
    expect(labels()).toContain('Marker');
    finish();
    await waitFor(() => expect(latest.encounterId).toBe('e1'));
    expect(labels()).toEqual(['Wolf', 'Lamplighter', 'Marker', 'Bandit 1', 'Bandit 2']);
  });

  it('places an encounter on the map it began on, though the GM stepped to another meanwhile', async () => {
    const finish = holdSaves();
    const crypt: Scene = { ...blank, id: 's2', title: 'Crypt', tokens: [] };
    const current = useCampaignStore.getState().current!;
    const saveScene = vi.fn(async (s: Scene) => s);
    useCampaignStore.setState({ current: { ...current, scenes: [yard, crypt] }, saveScene });
    render(<Harness initial={yard} />);
    await userEvent.click(screen.getByRole('button', { name: 'Place encounter…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Place Bridge ambush' }));
    act(() => showScene(crypt));
    finish();
    await waitFor(() => expect(saveScene).toHaveBeenCalled());
    expect(latest.id).toBe('s2');
    expect(latest.tokens).toEqual([]);
    expect(latest.encounterId).toBeUndefined();
    const placed = saveScene.mock.calls.at(-1)![0];
    expect(placed.id).toBe('s1');
    expect(placed.encounterId).toBe('e1');
    expect(placed.tokens.map((t) => t.label)).toEqual([
      'Wolf',
      'Lamplighter',
      'Bandit 1',
      'Bandit 2',
    ]);
  });

  it('keeps a token placed while Start combat is saving', async () => {
    const finish = holdSaves();
    render(<Harness initial={yard} />);
    await userEvent.click(screen.getByRole('button', { name: 'Start combat from tokens' }));
    await placeMarker();
    finish();
    await waitFor(() => expect(latest.encounterId).toBeDefined());
    expect(labels()).toEqual(['Wolf', 'Lamplighter', 'Marker']);
  });
});
