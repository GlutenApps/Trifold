import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankSheet } from '@trifold/rules';
import { CHARACTER_SCHEMA_VERSION, type Character, type CompendiumRecord } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { missingText } from './LinkedRow';
import { SheetView } from './SheetView';
import { SheetEditor } from './SheetEditor';

/** A sheet's rows linked to compendium records open to show the record's text (ADR 0073). */

const fireBolt = {
  schemaVersion: 1,
  id: 'r1',
  kind: 'spell',
  key: 'fire bolt',
  name: 'Fire Bolt',
  displayName: 'Fire Bolt',
  sourceId: 'srd-2024',
  edition: '2024',
  tags: [],
  data: {
    level: 0,
    school: 'V',
    time: '1 action',
    range: '120 feet',
    components: 'V, S',
    duration: 'Instantaneous',
    classes: ['Wizard'],
    text: 'You hurl a mote of fire at a creature or an object within range.',
    rolls: [],
    extra: {},
  },
} as unknown as CompendiumRecord;

const character: Character = {
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K1',
  name: 'Orrin',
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
    spells: [
      {
        id: 's1',
        name: 'Fire Bolt',
        level: 0,
        prepared: false,
        ref: { kind: 'spell', key: 'fire bolt', name: 'Fire Bolt' },
      },
      { id: 's2', name: 'Tidy Charm', level: 1, prepared: true },
    ],
    equipment: [
      {
        id: 'i1',
        name: 'Bag of Holding',
        quantity: 1,
        ref: { kind: 'item', key: 'bag of holding', name: 'Bag of Holding' },
      },
    ],
  },
  notes: '',
  createdAt: '2026-11-23T00:00:00.000Z',
  updatedAt: '2026-11-23T00:00:00.000Z',
};

beforeEach(() => {
  vi.mocked(window.trifold.compendium.findByKey).mockReset();
  vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (kind, key) =>
    kind === 'spell' && key === 'fire bolt' ? [fireBolt] : [],
  );
});

describe('linked rows on a sheet', () => {
  it('shows the record’s text only when the row is opened', async () => {
    const user = userEvent.setup();
    render(<SheetView character={character} />);
    // Linked records are read for the row's marks (concentration, attunement); the text itself
    // shows only once the row is opened.
    expect(screen.queryByTestId('linked-record')).toBeNull();
    await user.click(screen.getByText('Fire Bolt'));
    expect(await screen.findByTestId('linked-record')).toHaveTextContent('You hurl a mote of fire');
    expect(window.trifold.compendium.findByKey).toHaveBeenCalledWith('spell', 'fire bolt');
    // A cantrip has no slot to choose: no Cast at, its row's Cast is all of it.
    expect(screen.queryByRole('group', { name: 'Cast Fire Bolt at' })).toBeNull();
    // A spell's class list is the compendium's, not the sheet's: the spell is already this one's.
    expect(screen.getByTestId('linked-record')).not.toHaveTextContent('Classes');
  });

  it('reads the SRD 5.1 record of a row for a legacy character, the 2024 one otherwise', async () => {
    const legacy = {
      ...fireBolt,
      id: 'r1-2014',
      sourceId: 'srd-2014',
      edition: '2014',
      data: { ...(fireBolt as { data: object }).data, text: 'You hurl a mote of fire, 2014.' },
    } as unknown as CompendiumRecord;
    // The compendium's order puts the SRD 5.2.1 record first.
    vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (kind, key) =>
      kind === 'spell' && key === 'fire bolt' ? [fireBolt, legacy] : [],
    );
    const user = userEvent.setup();
    const { unmount } = render(<SheetView character={{ ...character, edition: '2014' }} />);
    await user.click(screen.getByText('Fire Bolt'));
    expect(await screen.findByTestId('linked-record')).toHaveTextContent('2014.');
    unmount();
    render(<SheetView character={character} />);
    await user.click(screen.getByText('Fire Bolt'));
    expect(await screen.findByTestId('linked-record')).not.toHaveTextContent('2014.');
  });

  it('casts an opened spell only at the levels the character can cast', async () => {
    const cure = {
      ...fireBolt,
      id: 'r2',
      key: 'cure wounds',
      name: 'Cure Wounds',
      displayName: 'Cure Wounds',
      data: {
        ...(fireBolt as { data: object }).data,
        level: 1,
        rolls: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => ({
          dice: `${level * 2}d8`,
          description: 'Healing',
          level,
        })),
      },
    } as unknown as CompendiumRecord;
    vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (kind, key) =>
      kind === 'spell' && key === 'cure wounds' ? [cure] : [],
    );
    const user = userEvent.setup();
    render(
      <SheetView
        character={{
          ...character,
          sheet: {
            ...character.sheet!,
            slots: [4, 2],
            spells: [
              {
                id: 's3',
                name: 'Cure Wounds',
                level: 1,
                prepared: true,
                ref: { kind: 'spell', key: 'cure wounds', name: 'Cure Wounds' },
              },
            ],
          },
        }}
      />,
    );
    await user.click(screen.getByText('Cure Wounds'));
    await screen.findByTestId('linked-record');
    // Cast at has a line per slot level the sheet has, with that level's dice; the record's own
    // roll buttons, a level each up to 9, give way to it.
    const at = within(screen.getByRole('group', { name: 'Cast Cure Wounds at' }));
    await waitFor(() => expect(at.getByText('4d8')).toBeInTheDocument());
    expect(at.getByText('Level 1')).toBeInTheDocument();
    expect(at.getByText('2d8')).toBeInTheDocument();
    expect(at.queryByText('Level 3')).toBeNull();
    expect(within(screen.getByTestId('linked-record')).queryByRole('button')).toBeNull();
  });

  it('says so when the record is not in the compendium now', async () => {
    const user = userEvent.setup();
    render(<SheetView character={character} />);
    await user.click(screen.getByText('Bag of Holding'));
    expect(await screen.findByTestId('linked-missing')).toHaveTextContent(
      'Bag of Holding is not in your compendium now.',
    );
  });

  it('says a shared option is from its book, no longer available, once it is gone (ADR 0091)', async () => {
    const user = userEvent.setup();
    const sheet = character.sheet!;
    render(
      <SheetView
        character={{
          ...character,
          campaign: { campaignId: 'J1', name: 'Greyford' },
          sheet: {
            ...sheet,
            equipment: [
              ...sheet.equipment,
              {
                id: 'i2',
                name: 'Ring of Warmth',
                quantity: 1,
                ref: {
                  kind: 'item',
                  key: 'ring of warmth',
                  name: 'Ring of Warmth',
                  from: { origin: 'shared', book: 'Book B' },
                },
              },
              {
                id: 'i3',
                name: 'Cloak of Protection',
                quantity: 1,
                ref: {
                  kind: 'item',
                  key: 'cloak of protection',
                  name: 'Cloak of Protection',
                  from: { origin: 'own', book: 'Book C' },
                },
              },
            ],
          },
        }}
      />,
    );
    // The name and the numbers stay; only the text is gone, and it says where it came from.
    await user.click(screen.getByRole('button', { name: 'Ring of Warmth' }));
    expect(await screen.findByTestId('linked-missing')).toHaveTextContent(
      'Ring of Warmth from Book B, no longer available. Its text shows again if you rejoin, or if you import your own copy of Book B.',
    );
    await user.click(screen.getByRole('button', { name: 'Ring of Warmth' }));
    await user.click(screen.getByRole('button', { name: 'Cloak of Protection' }));
    expect(await screen.findByTestId('linked-missing')).toHaveTextContent(
      'Cloak of Protection from your copy of Book C, which is not in your Library now.',
    );
  });

  it('names the book, or shared content when the book has no name, never a campaign', () => {
    expect(
      missingText({
        kind: 'spell',
        key: 'x',
        name: 'X',
        from: { origin: 'shared', book: 'Book B' },
      }).lead,
    ).toBe('from Book B, no longer available.');
    expect(
      missingText({ kind: 'spell', key: 'x', name: 'X', from: { origin: 'shared' } }).lead,
    ).toBe('from shared content, no longer available.');
    expect(missingText({ kind: 'spell', key: 'x', name: 'X' }).lead).toBe(
      'is not in your compendium now.',
    );
  });

  it('leaves a row without a link as plain text', () => {
    render(<SheetView character={character} />);
    expect(screen.getByText('Tidy Charm').closest('details')).toBeNull();
  });
});

describe('linked rows on the sheet being edited', () => {
  it('opens the text under the row, as on the sheet', async () => {
    useCharacterStore.setState({ characters: [character], openId: 'K1' });
    const user = userEvent.setup();
    render(<SheetEditor character={character} onDone={() => {}} />);
    expect(screen.getByText('Tidy Charm').closest('button')).toBeNull();
    const cantrips = within(screen.getByTestId('edit-level-0'));
    await user.click(cantrips.getByRole('button', { name: 'Fire Bolt' }));
    expect(await screen.findByTestId('linked-record')).toHaveTextContent('You hurl a mote of fire');
    await user.click(cantrips.getByRole('button', { name: 'Fire Bolt' }));
    expect(screen.queryByTestId('linked-record')).toBeNull();
  });

  it('drops the link when the row is renamed to something else, and says so', async () => {
    useCharacterStore.setState({ characters: [character], openId: 'K1' });
    const user = userEvent.setup();
    render(<SheetEditor character={character} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Change Fire Bolt' }));
    await user.type(screen.getByRole('textbox', { name: 'Fire Bolt name' }), 's');
    expect(useCharacterStore.getState().characters[0]!.sheet!.spells[0]!.ref).toBeUndefined();
    expect(screen.getByText(/no longer linked to Fire Bolt/)).toBeInTheDocument();
  });
});
