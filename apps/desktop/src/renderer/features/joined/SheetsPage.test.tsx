import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientView, CreatureView, JoinedSummary } from '@trifold/api';
import { blankSheet } from '@trifold/rules';
import { parseCompendiumXml } from '@trifold/importers';
import { CHARACTER_SCHEMA_VERSION, type Character } from '@trifold/schema';
import fixture from '../../../../../../fixtures/compendium-sample.xml?raw';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { useShellStore } from '../../stores/shellStore';
import { MyCharactersTool } from './MyCharactersTool';
import { PlayerTableProvider } from './PlayerTable';
import { SheetsPage } from './SheetsPage';
import { FormToggle } from '../character/Forms';
import { TablePage } from './TablePage';

const now = '2026-11-23T00:00:00.000Z';
/** The campaign, with a character paired with the PC `p1` (or with the next PC held). */
const campaign = (
  characterId: string | null = null,
  pcId: string | null = 'p1',
): JoinedSummary => ({
  campaignId: 'c1',
  campaignName: 'Greyford',
  displayName: 'Sam',
  sheets: characterId ? [{ pcId, characterId }] : [],
  joinedAt: now,
  lastLiveAt: null,
  openedAt: null,
  claimed: true,
});

const bren: Character = {
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K1',
  name: 'Bren',
  kind: 'trifold',
  edition: '2024',
  numbers: {
    classText: '',
    level: 1,
    maxHp: 10,
    ac: 10,
    initiativeBonus: 0,
    speed: 30,
    passives: { perception: 10, insight: 10, investigation: 10 },
    saves: {},
  },
  sheet: {
    ...blankSheet(),
    classes: [{ name: 'Rogue', subclass: '', level: 3 }],
    abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 12, cha: 10 },
    skills: { stealth: 'expertise' },
    attacks: [
      { id: 'a', name: 'Rapier', ability: 'dex', proficient: true, bonus: 0, damage: '1d8+3' },
    ],
  },
  sheetUrl: 'https://example.test/bren',
  notes: '',
  createdAt: now,
  updatedAt: now,
};

const creature = (extra: Partial<CreatureView> = {}): CreatureView => ({
  kind: 'pc',
  id: 'p1',
  name: 'Brannoc',
  hp: { current: 20, max: 24, temp: 0 },
  ac: 16,
  conditions: [],
  inFight: false,
  needsInitiative: false,
  editable: { hp: true, maxHp: true, ac: true, conditions: true },
  movementLocked: false,
  ...extra,
});

const view = (mine: CreatureView[]): ClientView => ({
  campaignName: 'Greyford',
  live: true,
  mine,
  picker: [],
  map: null,
  reclaimMode: 'open',
});

let table: { link(link: string): void; state(v: ClientView): void };

beforeEach(() => {
  const listeners = new Map<string, (payload: never) => void>();
  window.trifold.on = vi.fn((event: string, listener: (payload: never) => void) => {
    listeners.set(event, listener);
    return () => undefined;
  }) as never;
  window.trifold.joined.send = vi.fn(async () => undefined);
  vi.mocked(window.trifold.joined.lastView).mockResolvedValue(null);
  vi.mocked(window.trifold.characters.list).mockResolvedValue([bren]);
  vi.mocked(window.trifold.joined.linkCharacter).mockClear();
  useCharacterStore.setState({
    characters: [],
    loaded: false,
    openId: null,
    editingSheet: false,
    error: null,
  });
  useJoinedStore.setState({ current: campaign(), joined: [campaign()] });
  table = {
    link: (link) =>
      act(() => (listeners.get('joinedLink') as (e: object) => void)({ campaignId: 'c1', link })),
    state: (v) =>
      act(() =>
        (listeners.get('joinedMessage') as (e: object) => void)({
          campaignId: 'c1',
          message: { type: 'state', ...v },
        }),
      ),
  };
});

function mount(node: React.ReactNode, v?: ClientView) {
  render(
    <PlayerTableProvider campaign={useJoinedStore.getState().current!}>{node}</PlayerTableProvider>,
  );
  if (v) {
    table.link('open');
    table.state(v);
  }
}

describe('Sheets (ADR 0069)', () => {
  it('offers the setup choices when none is linked (ADR 0078), and shows one once it is', async () => {
    mount(<SheetsPage />);
    const setup = await screen.findByTestId('sheet-setup');
    expect(within(setup).getByRole('button', { name: 'Build one' })).toBeInTheDocument();
    expect(
      within(setup).getByRole('combobox', { name: 'Use a character from your Library' }),
    ).toBeInTheDocument();
    await act(() => useJoinedStore.getState().linkCharacter(null, 'K1'));
    expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('c1', null, 'K1');
    expect(await screen.findByTestId('sheet-view')).toHaveTextContent('Bren');
  });

  it('shows the linked sheet worked out, with the table’s live HP above it', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    mount(<SheetsPage />, view([creature()]));
    const sheet = await screen.findByTestId('sheet-view');
    expect(sheet).toHaveTextContent('Rogue 3');
    // Dex 16, no armour: AC 13; stealth with expertise at 3rd level: +7.
    expect(within(screen.getByLabelText('Numbers')).getByText('13')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Skills')).getByText('+7')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Roll Rapier attack' })).toHaveTextContent('+5');
    expect(screen.getByTestId('sheet-live')).toHaveTextContent('20');
    // The table's maximum (24) is not the sheet's (10) until the GM takes the new numbers.
    expect(within(screen.getByLabelText('Numbers')).getByText('table 24')).toBeInTheDocument();
  });

  it('shows the table’s death saves at 0 HP in the turn bar, read only', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    const down = { hp: { current: 0, max: 24, temp: 0 }, inFight: true };
    mount(<SheetsPage />, view([creature({ ...down, deathSaves: { successes: 1, failures: 2 } })]));
    const saves = await screen.findByRole('group', { name: 'Death saves' });
    expect(within(saves).getByRole('group', { name: 'Successes: 1 of 3' })).toBeInTheDocument();
    expect(within(saves).getByRole('group', { name: 'Failures: 2 of 3' })).toBeInTheDocument();
    // The GM's tracker keeps them: nothing to press, and no roll of the player's own.
    expect(within(saves).queryByRole('button')).toBeNull();
    // Three failures at the table: the tracker has the character dead.
    table.state(view([creature({ ...down, dead: true })]));
    expect(
      within(screen.getByRole('group', { name: 'Death saves' })).getByRole('status'),
    ).toHaveTextContent('Dead');
    // Healed: the saves go.
    table.state(view([creature({ inFight: true })]));
    expect(screen.queryByRole('group', { name: 'Death saves' })).toBeNull();
  });

  it('rolls from the sheet at the table, saying what the roll is for (ADR 0075)', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    const user = userEvent.setup();
    mount(<SheetsPage />, view([creature()]));
    await screen.findByTestId('sheet-view');
    await user.click(screen.getByRole('button', { name: 'Advantage' }));
    await user.click(screen.getByRole('button', { name: 'Roll Stealth check' }));
    expect(window.trifold.joined.send).toHaveBeenLastCalledWith('c1', {
      type: 'roll',
      expression: '1d20+7 adv',
      for: 'Stealth check',
      // Named for the PC whose sheet this is (ADR 0091).
      as: { creatureKind: 'pc', creatureId: 'p1' },
    });
    // Advantage was for that roll only.
    expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Roll Rapier damage' }));
    expect(window.trifold.joined.send).toHaveBeenLastCalledWith('c1', {
      type: 'roll',
      expression: '1d8+3',
      for: 'Rapier damage',
      as: { creatureKind: 'pc', creatureId: 'p1' },
    });
  });

  it('enters an initiative roll at the table while the fight waits for it', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    const user = userEvent.setup();
    mount(<SheetsPage />, view([creature({ inFight: true, needsInitiative: true })]));
    await screen.findByTestId('sheet-view');
    await user.click(screen.getByRole('button', { name: 'Roll Initiative' }));
    expect(window.trifold.joined.send).toHaveBeenLastCalledWith('c1', {
      type: 'roll',
      expression: '1d20+3',
      for: 'Initiative',
      initiative: { creatureKind: 'pc', creatureId: 'p1' },
      as: { creatureKind: 'pc', creatureId: 'p1' },
    });
  });

  it('opens the sheet link in a web tab, and edits on the sheet itself', async () => {
    const addWebTab = vi.fn();
    useShellStore.setState({ addWebTab } as never);
    // Holding nothing: the character for the next PC held shows.
    useJoinedStore.setState({ current: campaign('K1', null) });
    const user = userEvent.setup();
    mount(<SheetsPage />);
    await user.click(await screen.findByRole('button', { name: 'Open character sheet' }));
    expect(addWebTab).toHaveBeenCalledWith({
      url: 'https://example.test/bren',
      title: 'Bren’s sheet',
    });
    await user.click(screen.getByRole('button', { name: 'Edit Bren' }));
    expect(screen.getByTestId('sheet-editor')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByTestId('sheet-view')).toBeInTheDocument();
  });

  it('changes an External character’s rules, and Done writes what was changed', async () => {
    const external: Character = { ...bren, kind: 'external', sheet: undefined };
    vi.mocked(window.trifold.characters.list).mockResolvedValue([external]);
    const save = vi.mocked(window.trifold.characters.save);
    save.mockReset();
    save.mockImplementation(async (c) => c);
    useJoinedStore.setState({ current: campaign('K1', null) });
    useCharacterStore.setState({ editingSheet: true });
    const user = userEvent.setup();
    mount(<SheetsPage />);
    const editor = within(await screen.findByTestId('sheet-editing'));
    await user.selectOptions(editor.getByRole('combobox', { name: 'Rules' }), 'Legacy rules');
    expect(useCharacterStore.getState().characters[0]!.edition).toBe('2014');
    expect(save).not.toHaveBeenCalled();
    await user.click(editor.getByRole('button', { name: 'Done' }));
    // Written at once, not when the save's own wait runs out.
    await act(async () => {});
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ id: 'K1', edition: '2014' }));
    expect(useCharacterStore.getState().editingSheet).toBe(false);
  });

  it('switches to a companion, which shows what the table sends of it', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    const user = userEvent.setup();
    mount(
      <SheetsPage />,
      view([
        creature(),
        creature({
          kind: 'summon',
          id: 't9',
          name: 'Wolf',
          ac: 13,
          summon: {
            owner: { kind: 'pc', id: 'p1' },
            type: 'Beast',
            persistent: false,
            concentrationLost: false,
          },
        }),
      ]),
    );
    await user.click(await screen.findByRole('tab', { name: 'Wolf' }));
    expect(screen.getByTestId('companion-sheet')).toHaveTextContent('Beast · AC 13');
    await user.click(screen.getByRole('tab', { name: 'Brannoc' }));
    expect(screen.getByTestId('sheet-view')).toBeInTheDocument();
  });

  it('shows a companion’s stat block from what the GM shared, under its live numbers', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    // An SRD stat block, read from the compendium fixture, as the GM's shared copy.
    const shrub = parseCompendiumXml(fixture, {
      sourceId: 'src',
      defaultEdition: '2014',
    }).records.find((r) => r.name === 'Awakened Shrub')!;
    const shared = { ...shrub, id: 'shared:c1:hb-shrub', sourceId: 'shared:c1' };
    vi.mocked(window.trifold.compendium.get).mockImplementation(async (id) =>
      id === 'shared:c1:hb-shrub' ? (shared as never) : null,
    );
    const user = userEvent.setup();
    mount(
      <SheetsPage />,
      view([
        creature(),
        creature({
          kind: 'npc',
          id: 'n-shrub',
          name: 'Bramble',
          ac: 11,
          companionOf: 'p1',
          statBlock: { recordId: 'hb-shrub', key: 'awakened shrub' },
        }),
        creature({
          kind: 'npc',
          id: 'n-cat',
          name: 'Whiskers',
          ac: 12,
          companionOf: 'p1',
          statBlock: { recordId: 'hb-cat', key: 'cat' },
        }),
      ]),
    );
    await user.click(await screen.findByRole('tab', { name: 'Bramble' }));
    expect(await screen.findByTestId('companion-statblock')).toHaveTextContent('False Appearance');
    expect(screen.getByTestId('sheet-live')).toBeInTheDocument();
    // One the player's Trifold does not have yet says so.
    await user.click(screen.getByRole('tab', { name: 'Whiskers' }));
    expect(
      await screen.findByText(/Its stat block is not on this computer yet/),
    ).toBeInTheDocument();
    expect(window.trifold.compendium.findByKey).toHaveBeenCalledWith('monster', 'cat');
  });
});

describe('My characters and Sheets (ADR 0069)', () => {
  it('opens the sheet from a row, and the pencil opens it to edit', async () => {
    const openMajor = vi.fn();
    useShellStore.setState({ openMajor } as never);
    useJoinedStore.setState({ current: campaign('K1') });
    const user = userEvent.setup();
    mount(<MyCharactersTool />, view([creature()]));
    expect(await screen.findByTestId('character-link')).toHaveTextContent('Your sheet: Bren');
    await user.click(screen.getByRole('button', { name: 'Open Brannoc’s sheet' }));
    expect(openMajor).toHaveBeenLastCalledWith('sheets');
    expect(useCharacterStore.getState().editingSheet).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Edit Brannoc’s sheet' }));
    expect(useCharacterStore.getState().editingSheet).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    await waitFor(() =>
      expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('c1', 'p1', null),
    );
  });

  it('makes a new character, links it and opens it to fill in', async () => {
    const openMajor = vi.fn();
    useShellStore.setState({ openMajor } as never);
    vi.mocked(window.trifold.characters.list).mockResolvedValue([]);
    const user = userEvent.setup();
    mount(<MyCharactersTool />, view([creature()]));
    // A regular button, the height of the list beside it.
    const make = await screen.findByRole('button', { name: 'New character' });
    expect(make).toHaveClass('btn');
    expect(make).not.toHaveClass('small');
    await user.click(make);
    await user.click(screen.getByRole('radio', { name: 'Trifold character' }));
    await user.click(screen.getByRole('radio', { name: 'Blank sheet' }));
    await user.type(screen.getByRole('textbox', { name: 'Character name' }), 'Wren');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(window.trifold.joined.linkCharacter).toHaveBeenCalled());
    const [, pcId, linked] = vi.mocked(window.trifold.joined.linkCharacter).mock.calls[0]!;
    expect(pcId).toBe('p1');
    expect(useCharacterStore.getState().characters.find((c) => c.id === linked)?.name).toBe('Wren');
    await waitFor(() => expect(openMajor).toHaveBeenCalledWith('sheets'));
    expect(useCharacterStore.getState().editingSheet).toBe(true);
  });
});

describe('Two PCs held, each with its own sheet (ADR 0091)', () => {
  const wren: Character = { ...bren, id: 'K2', name: 'Wren', sheetUrl: undefined };
  const both = (): JoinedSummary => ({
    ...campaign(),
    sheets: [
      { pcId: 'p1', characterId: 'K1' },
      { pcId: 'p2', characterId: 'K2' },
    ],
  });
  const ilsa = creature({ id: 'p2', name: 'Ilsa' });

  it('gives each PC’s row its own sheet, named for the PC, and unlinks one alone', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([bren, wren]);
    useJoinedStore.setState({ current: both() });
    const user = userEvent.setup();
    mount(<MyCharactersTool />, view([creature(), ilsa]));
    await waitFor(() =>
      expect(screen.getAllByTestId('character-link').map((l) => l.textContent)).toEqual([
        expect.stringContaining('Brannoc’s sheet: Bren'),
        expect.stringContaining('Ilsa’s sheet: Wren'),
      ]),
    );
    // Each PC held has Edit.
    expect(screen.getByRole('button', { name: 'Edit Ilsa’s sheet' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Unlink Wren from Ilsa' }));
    expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('c1', 'p2', null);
  });

  it('shows the sheet paired with the PC picked in the switcher', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([bren, wren]);
    useJoinedStore.setState({ current: both() });
    const user = userEvent.setup();
    mount(<SheetsPage />, view([creature(), ilsa]));
    expect(await screen.findByTestId('sheet-view')).toHaveTextContent('Bren');
    await user.click(screen.getByRole('tab', { name: 'Ilsa' }));
    expect(await screen.findByTestId('sheet-view')).toHaveTextContent('Wren');
  });

  it('never offers one PC’s Undo on the other’s sheet', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([bren, wren]);
    useJoinedStore.setState({ current: both() });
    const user = userEvent.setup();
    mount(<SheetsPage />, view([creature(), ilsa]));
    await user.click(await screen.findByRole('button', { name: 'Short rest' }));
    const readout = screen.getByTestId('sheet-last-roll');
    expect(within(readout).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Ilsa' }));
    expect(await screen.findByTestId('sheet-view')).toHaveTextContent('Wren');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('starts the editor’s Undo afresh on the other PC’s sheet', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([bren, wren]);
    useJoinedStore.setState({ current: both() });
    useCharacterStore.setState({ editingSheet: true });
    const user = userEvent.setup();
    mount(<SheetsPage />, view([creature(), ilsa]));
    await user.click(await screen.findByRole('button', { name: 'More Strength' }));
    expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled();
    await user.click(screen.getByRole('tab', { name: 'Ilsa' }));
    await waitFor(() => expect(screen.getByDisplayValue('Wren')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    expect(screen.getByTestId('edit-status')).toHaveTextContent('Changes save as you make them.');
  });

  it('asks for the sheet of the PC that has none, and a pick from another campaign moves it here', async () => {
    const marsh = { campaignId: 'm1', name: 'Marsh' };
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      bren,
      { ...wren, campaign: marsh },
    ]);
    vi.mocked(window.trifold.joined.linkCharacter).mockResolvedValueOnce(both());
    useJoinedStore.setState({ current: campaign('K1') });
    const user = userEvent.setup();
    mount(<TablePage />, view([creature(), ilsa]));
    const setup = await screen.findByRole('region', { name: 'Your sheet for Ilsa' });
    const list = within(setup).getByRole('combobox', { name: 'Use a character from your Library' });
    // Bren is Brannoc's sheet already: not offered for Ilsa.
    expect(within(list).queryByRole('option', { name: 'Bren' })).toBeNull();
    await user.selectOptions(list, 'Wren (in Marsh: moves here)');
    expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('c1', 'p2', 'K2');
    await waitFor(() =>
      expect(useCharacterStore.getState().characters.find((c) => c.id === 'K2')?.campaign).toEqual({
        campaignId: 'c1',
        name: 'Greyford',
      }),
    );
  });
});

describe('The marks in pick lists (ADR 0091)', () => {
  it('leaves out the archived and puts the dead last, with the mark', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      { ...bren, id: 'K2', name: 'Cass', dead: true },
      { ...bren, id: 'K3', name: 'Dov', archived: true },
      bren,
    ]);
    mount(<MyCharactersTool />, view([creature()]));
    const list = await screen.findByRole('combobox', { name: 'Link a character' });
    await waitFor(() =>
      expect(
        within(list)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['Link a character…', 'Bren', 'Cass (dead)']),
    );
  });
});

describe('A pairing past a release (ADR 0091)', () => {
  it('offers a character paired with a PC released for the next PC, not one paired with a PC held', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    const user = userEvent.setup();
    mount(<TablePage />, {
      ...view([]),
      picker: [{ kind: 'pc', id: 'p1', name: 'Brannoc', inUse: false, holderOnline: false }],
    });
    const bring = await screen.findByRole('region', { name: 'Bringing a new character?' });
    await user.selectOptions(
      within(bring).getByRole('combobox', { name: 'Use a character from your Library' }),
      'K1',
    );
    expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('c1', null, 'K1');
  });
});

describe('Take another character (ADR 0091)', () => {
  const wren = { kind: 'pc' as const, id: 'p2', name: 'Wren', inUse: false, holderOnline: false };

  it('opens the picker on the VTT tab from My characters, keeping the PC held, until one is taken', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    const openMajor = vi.spyOn(useShellStore.getState(), 'openMajor');
    const user = userEvent.setup();
    mount(
      <>
        <MyCharactersTool />
        <TablePage />
      </>,
      { ...view([creature()]), picker: [wren] },
    );
    expect(screen.queryByRole('heading', { name: 'Pick your character' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Take another character' }));
    expect(openMajor).toHaveBeenCalledWith('table');
    expect(screen.getByTestId('taking-another')).toHaveTextContent('You keep Brannoc.');
    expect(screen.getByRole('heading', { name: 'Pick your character' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Wren/ }));
    expect(vi.mocked(window.trifold.joined.send).mock.calls.at(-1)![1]).toMatchObject({
      type: 'claim',
      creatureKind: 'pc',
      creatureId: 'p2',
    });
    // The GM's table says Wren is this device's too: back to the map, holding both.
    table.state({ ...view([creature(), creature({ id: 'p2', name: 'Wren' })]), picker: [] });
    expect(screen.queryByTestId('taking-another')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Pick your character' })).toBeNull();
    openMajor.mockRestore();
  });

  it('asks the GM for a new PC while holding one, and goes back to the map on its own button', async () => {
    useJoinedStore.setState({
      current: {
        ...campaign('K1'),
        sheets: [
          { pcId: 'p1', characterId: 'K1' },
          { pcId: null, characterId: 'K2' },
        ],
      },
    });
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      bren,
      { ...bren, id: 'K2', name: 'Ilsa' },
    ]);
    const user = userEvent.setup();
    mount(
      <>
        <MyCharactersTool />
        <TablePage />
      </>,
      { ...view([creature()]), picker: [wren] },
    );
    await user.click(screen.getByRole('button', { name: 'Take another character' }));
    await user.click(await screen.findByRole('button', { name: 'Ask your GM to add Ilsa' }));
    const sent = vi.mocked(window.trifold.joined.send).mock.calls.at(-1)![1];
    expect(sent).toMatchObject({ type: 'sheetOffer', offer: { name: 'Ilsa' } });
    expect(sent).not.toHaveProperty('creatureId');
    await user.click(screen.getByRole('button', { name: 'Back to the map' }));
    expect(screen.queryByTestId('taking-another')).toBeNull();
  });
});

describe('New PC from player sheet, the player’s side (ADR 0072)', () => {
  it('asks the GM to add the linked character while holding nothing', async () => {
    useJoinedStore.setState({ current: campaign('K1', null) });
    const user = userEvent.setup();
    mount(<TablePage />, {
      ...view([]),
      picker: [{ kind: 'pc', id: 'p1', name: 'Brannoc', inUse: false, holderOnline: false }],
    });
    await user.click(await screen.findByRole('button', { name: 'Ask your GM to add Bren' }));
    const sent = vi.mocked(window.trifold.joined.send).mock.calls.at(-1)![1];
    expect(sent).toMatchObject({
      type: 'sheetOffer',
      label: 'Sam',
      offer: { name: 'Bren', numbers: { level: 3, ac: 13 }, sheetUrl: 'https://example.test/bren' },
    });
    expect(sent).not.toHaveProperty('creatureId');
  });

  it('without a linked character, offers to bring one instead (ADR 0078)', async () => {
    const user = userEvent.setup();
    mount(<TablePage />, {
      ...view([]),
      picker: [{ kind: 'pc', id: 'p1', name: 'Brannoc', inUse: false, holderOnline: false }],
    });
    await screen.findByRole('heading', { name: /Pick your character/ });
    expect(screen.queryByTestId('ask-new-pc')).toBeNull();
    const bring = await screen.findByRole('region', { name: 'Bringing a new character?' });
    // Nothing is held, so there is no PC to name a character after, and no Not now.
    expect(within(bring).queryByRole('button', { name: /^Use / })).toBeNull();
    expect(within(bring).queryByRole('button', { name: 'Not now' })).toBeNull();
    await user.selectOptions(
      within(bring).getByRole('combobox', { name: 'Use a character from your Library' }),
      'K1',
    );
    expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('c1', null, 'K1');
  });
});

describe('Setting up a sheet at the table (ADR 0078)', () => {
  it('asks for a sheet above the map while the PC held has none, and links one named like it', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      bren,
      { ...bren, id: 'K2', name: 'Brannoc' },
    ]);
    const user = userEvent.setup();
    mount(<TablePage />, view([creature()]));
    const setup = await screen.findByRole('region', { name: 'Your sheet for Brannoc' });
    await user.click(within(setup).getByRole('button', { name: 'Use Brannoc' }));
    expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('c1', 'p1', 'K2');
  });

  it('builds one with the PC’s name, or imports one, from the same card', async () => {
    const user = userEvent.setup();
    mount(<TablePage />, view([creature()]));
    const setup = await screen.findByRole('region', { name: 'Your sheet for Brannoc' });
    // No character is named like the PC: Build one leads.
    expect(within(setup).getByRole('button', { name: 'Build one' })).toHaveClass('primary');
    await user.click(within(setup).getByRole('button', { name: 'Build one' }));
    const panel = screen.getByTestId('new-character');
    expect(within(panel).getByRole('textbox', { name: 'Character name' })).toHaveValue('Brannoc');
    expect(within(panel).getByRole('radio', { name: /Guided builder/ })).toBeChecked();
    await user.keyboard('{Escape}');
    await user.click(
      within(screen.getByTestId('sheet-setup')).getByRole('button', { name: 'Import from PDF' }),
    );
    expect(
      within(screen.getByTestId('new-character')).getByRole('radio', { name: /Import from PDF/ }),
    ).toBeChecked();
  });

  it('goes for the session on Not now, and never shows once a sheet is linked', async () => {
    const user = userEvent.setup();
    mount(<TablePage />, view([creature()]));
    const setup = await screen.findByRole('region', { name: 'Your sheet for Brannoc' });
    await user.click(within(setup).getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('sheet-setup')).toBeNull();
    sessionStorage.clear();
  });

  it('is not asked when a sheet is linked', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    mount(<TablePage />, view([creature()]));
    await waitFor(() => expect(useCharacterStore.getState().loaded).toBe(true));
    expect(screen.queryByTestId('sheet-setup')).toBeNull();
  });
});

describe('Forms', () => {
  const shrub = () =>
    parseCompendiumXml(fixture, { sourceId: 'srd-2024', defaultEdition: '2014' }).records.find(
      (r) => r.name === 'Awakened Shrub',
    )!;

  it('shows a pinned form as a tab, its stat block under the character’s own live numbers', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      { ...bren, forms: [{ kind: 'monster', key: 'awakened shrub', name: 'Awakened Shrub' }] },
    ]);
    vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (kind, key) =>
      kind === 'monster' && key === 'awakened shrub' ? [shrub()] : [],
    );
    useJoinedStore.setState({ current: campaign('K1') });
    const user = userEvent.setup();
    mount(<SheetsPage />, view([creature()]));
    await user.click(await screen.findByRole('tab', { name: 'Awakened Shrub' }));
    const sheet = screen.getByTestId('form-sheet');
    expect(sheet).toHaveTextContent(
      'A form of Bren. Hit points, conditions and the token stay Bren’s.',
    );
    expect(await screen.findByTestId('linked-record')).toHaveTextContent('False Appearance');
    // The character's own HP, not a second pool.
    expect(screen.getByTestId('sheet-live')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Brannoc' }));
    expect(screen.getByTestId('sheet-view')).toBeInTheDocument();
  });

  it('adds a form from a search while editing, and removes it', async () => {
    vi.mocked(window.trifold.compendium.search).mockResolvedValue({
      rows: [
        {
          id: 'm1',
          kind: 'monster',
          key: 'awakened shrub',
          name: 'Awakened Shrub',
          displayName: 'Awakened Shrub',
          sourceId: 'srd-2024',
          sourceName: 'SRD 5.2',
          edition: '2024',
          editions: ['2024'],
          otherVersions: [],
          cr: '0',
        } as never,
      ],
      total: 1,
      tookMs: 0,
    });
    useJoinedStore.setState({ current: campaign('K1') });
    useCharacterStore.setState({ editingSheet: true });
    const user = userEvent.setup();
    mount(<SheetsPage />, view([creature()]));
    const forms = within(await screen.findByTestId('forms-section'));
    await user.type(forms.getByRole('searchbox', { name: 'Add a form' }), 'shrub');
    await user.click(await forms.findByRole('button', { name: 'Awakened Shrub' }));
    const saved = () => useCharacterStore.getState().characters.find((c) => c.id === 'K1')!;
    expect(saved().forms).toEqual([
      { kind: 'monster', key: 'awakened shrub', name: 'Awakened Shrub' },
    ]);
    // Taken off the sheet at once, with the quiet close: the creature stays in the compendium.
    const remove = forms.getByRole('button', { name: 'Remove Awakened Shrub' });
    expect(remove).not.toHaveClass('danger');
    await user.click(remove);
    expect(saved().forms).toEqual([]);
  });

  it('pins a creature as a form from its compendium page, for the linked character only', async () => {
    useJoinedStore.setState({ current: campaign('K1', null) });
    useCharacterStore.setState({ characters: [bren], loaded: true });
    const user = userEvent.setup();
    const { unmount } = render(<FormToggle record={shrub()} />);
    const pin = screen.getByRole('button', { name: 'Pin as a form' });
    expect(pin).toHaveAttribute('aria-pressed', 'false');
    await user.click(pin);
    expect(useCharacterStore.getState().characters[0]!.forms).toEqual([
      { kind: 'monster', key: 'awakened shrub', name: 'Awakened Shrub' },
    ]);
    unmount();
    // No joined campaign, no character to pin to.
    useJoinedStore.setState({ current: null });
    render(<FormToggle record={shrub()} />);
    expect(screen.queryByRole('button', { name: 'Pin as a form' })).toBeNull();
  });
});

describe('Resources at the table (ADR 0074)', () => {
  it('sends a spent hit die’s healing to the table as an HP change', async () => {
    useJoinedStore.setState({ current: campaign('K1') });
    const user = userEvent.setup();
    mount(<SheetsPage />, view([creature()]));
    await user.click(await screen.findByRole('button', { name: 'Spend a d8' }));
    expect(window.trifold.joined.send).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({
        type: 'intent',
        creatureKind: 'pc',
        creatureId: 'p1',
        intent: { kind: 'hp', delta: expect.any(Number) },
      }),
    );
  });
});
