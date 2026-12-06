import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHARACTER_SCHEMA_VERSION,
  Sheet,
  type Character,
  type CharacterBuild,
  type CompendiumRecord,
} from '@trifold/schema';
import { useCompendiumStore } from '../../stores/compendiumStore';
import { useSourcesStore } from '../../stores/sourcesStore';
import { bookLamplighter, plainClass, withExtra } from '../../test/builderFixtures';
import { ReviewStep } from './builder/builderParts';
import { classDefinitions, contentForCharacter } from './classDefinitions';
import { previewCharacter } from './previewCharacter';
import { SheetView } from './SheetView';

const feature = (name: string) => ({
  name,
  text: '',
  optional: false,
  rolls: [],
  modifiers: [],
});

/** The SRD 5.2.1 Fighter as the snapshot holds it, cut to its first two levels. */
const records = [
  {
    schemaVersion: 1,
    sourceId: 'srd-2024',
    edition: '2024',
    tags: [],
    id: 'c1',
    kind: 'class',
    key: 'fighter',
    name: 'Fighter',
    displayName: 'Fighter',
    data: {
      hd: 10,
      proficiency: 'Strength, Constitution, Athletics, Perception',
      numSkills: 2,
      levels: [
        { level: 1, scoreImprovement: false, features: [feature('Second Wind')], counters: [] },
        { level: 2, scoreImprovement: false, features: [feature('Action Surge')], counters: [] },
      ],
      extra: { casterType: ['NONE'], primaryAbility: ['Strength'], equipment: [] },
    },
  },
  {
    // A class from an imported book, written the XML way (made up: our own name and text).
    schemaVersion: 1,
    sourceId: 'xml-1',
    edition: '2024',
    tags: [],
    id: 'x1',
    kind: 'class',
    key: 'lamplighter',
    name: 'Lamplighter [5.5e]',
    displayName: 'Lamplighter',
    data: {
      hd: 8,
      proficiency: 'Dexterity, Wisdom, Insight, Perception',
      numSkills: 1,
      levels: [
        {
          level: 1,
          scoreImprovement: false,
          features: [feature('Level 1: Kindle')],
          counters: [],
        },
        {
          level: 1,
          scoreImprovement: false,
          features: [
            { ...feature('Becoming a Lamplighter as a Level 1 Character'), optional: true },
          ],
          counters: [],
        },
      ],
      extra: {},
    },
  },
] as unknown as CompendiumRecord[];

const character = (over: Partial<Sheet> = {}): Character => ({
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K1',
  name: 'Tamsin',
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
  sheet: Sheet.parse({
    classes: [{ name: 'Fighter', level: 2 }],
    abilities: { str: 16, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
    maxHp: 30,
    saves: ['str', 'con', 'wis'],
    features: [
      { id: 'f1', name: 'Second Wind' },
      { id: 'f2', name: 'Action Surge' },
    ],
    ...over,
  }),
  notes: '',
  createdAt: '2026-12-03T00:00:00.000Z',
  updatedAt: '2026-12-03T00:00:00.000Z',
});

/** A build log for the Fighter above: its first level, and one level gained since. */
const log = (over: Partial<CharacterBuild> = {}): CharacterBuild => ({
  edition: '2024',
  class: { kind: 'class', key: 'fighter', name: 'Fighter' },
  size: 'Medium',
  classSkills: [],
  hitPoints: [8],
  improvements: [],
  ...over,
});

beforeEach(() => {
  vi.mocked(window.trifold.compendium.search).mockImplementation(async (q) => ({
    rows: records
      .filter((r) => r.kind === q.kind && (!q.sourceIds || q.sourceIds.includes(r.sourceId)))
      .map((r) => ({ id: r.id }) as never),
    total: 0,
    tookMs: 0,
  }));
  vi.mocked(window.trifold.compendium.get).mockImplementation(
    async (id) => records.find((r) => r.id === id) ?? null,
  );
});

describe('the rules check on the sheet (ADR 0085)', () => {
  it('counts what is outside the class rules, marks it in red, and lists it', async () => {
    const user = userEvent.setup();
    render(<SheetView character={character()} />);
    // Fighter 2, Con +2: at most 24 HP; a Wisdom save no Fighter has.
    const count = await screen.findByRole('button', { name: '2 outside of class rules' });
    expect(screen.getByText('(outside of class rules)', { selector: '.sh-vital *' })).toBeTruthy();
    expect(screen.getAllByTitle('Outside of class rules')).toHaveLength(2);
    await user.click(count);
    const list = screen.getByTestId('class-check');
    expect(list).toHaveTextContent('Max HP 30 A Fighter 2 with Constitution +2 has at most 24.');
    expect(list).toHaveTextContent(
      'Wisdom save Proficiency a Fighter does not give: its saves are Strength and Constitution.',
    );
    // Read-only here: no Keep as is.
    expect(within(list).queryByRole('button', { name: /^Keep/ })).toBeNull();
  });

  it('keeps a finding as it is, and checks it again', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const { rerender } = render(<SheetView character={character()} resources={{ onChange }} />);
    await user.click(await screen.findByRole('button', { name: '2 outside of class rules' }));
    await user.click(screen.getByRole('button', { name: 'Keep Wisdom save as is' }));
    const kept = onChange.mock.calls[0]![0] as Sheet;
    expect(kept.kept).toEqual(['save.wis']);
    rerender(<SheetView character={character({ kept: ['save.wis'] })} resources={{ onChange }} />);
    expect(screen.getByRole('button', { name: '1 outside of class rules' })).toBeTruthy();
    expect(screen.getAllByTitle('Outside of class rules')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Check Wisdom save again' }));
    expect((onChange.mock.calls[1]![0] as Sheet).kept).toEqual([]);
  });

  it('checks a class from an imported book', async () => {
    const user = userEvent.setup();
    render(
      <SheetView
        character={character({
          classes: [{ name: 'Lamplighter', subclass: '', level: 1 }],
          maxHp: 10,
          saves: ['dex', 'wis', 'cha'],
          features: [{ id: 'f1', name: 'Kindle', from: '', text: '' }],
        })}
      />,
    );
    await user.click(await screen.findByRole('button', { name: '1 outside of class rules' }));
    expect(screen.getByTestId('class-check')).toHaveTextContent(
      'Charisma save Proficiency a Lamplighter does not give: its saves are Dexterity and Wisdom.',
    );
  });

  it('says a class it has no definition for is not checked', async () => {
    const user = userEvent.setup();
    render(
      <SheetView
        character={character({ classes: [{ name: 'Tinkerer', subclass: '', level: 3 }] })}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Class rules not checked' }));
    expect(screen.getByTestId('class-check')).toHaveTextContent(
      'Tinkerer Not among the classes Trifold checks against, so its class rules are not checked.',
    );
    expect(screen.queryAllByTitle('Outside of class rules')).toHaveLength(0);
  });

  it('notes that several classes’ slots are not checked when one casts by its book’s own table', async () => {
    // The Fighter above, a Wizard, and a book class whose own table is not the SRD's.
    const wizard = withExtra(plainClass('c4', 'wizard', 'Wizard', 6, 'Intelligence'), {
      casterType: ['FULL'],
    });
    const shown = [records[0]!, bookLamplighter, wizard];
    // A new list of sources forgets the class definitions read for the last test.
    useSourcesStore.setState({ sources: [] });
    vi.mocked(window.trifold.compendium.search).mockImplementation(async (q) => ({
      rows: shown
        .filter((r) => r.kind === q.kind && (!q.sourceIds || q.sourceIds.includes(r.sourceId)))
        .map((r) => ({ id: r.id }) as never),
      total: 0,
      tookMs: 0,
    }));
    vi.mocked(window.trifold.compendium.get).mockImplementation(
      async (id) => shown.find((r) => r.id === id) ?? null,
    );
    const user = userEvent.setup();
    render(
      <SheetView
        character={character({
          classes: [
            { name: 'Lamplighter', subclass: '', level: 3 },
            { name: 'Wizard', subclass: '', level: 1 },
          ],
          maxHp: 30,
          saves: ['wis', 'cha'],
          slots: [7, 1],
          features: [
            { id: 'f1', name: 'Wick', from: '', text: '' },
            { id: 'f2', name: 'Spellcasting', from: '', text: '' },
          ],
        })}
      />,
    );
    await user.click(await screen.findByRole('button', { name: /class rules/i }));
    const list = screen.getByTestId('class-check');
    expect(within(list).getByText('Not checked')).toBeInTheDocument();
    expect(list).toHaveTextContent(
      'Spell slots Not checked: Lamplighter’s spells follow its book’s own table, which the multiclass rules don’t cover. Set them from your book.',
    );
    // The slots are not marked as outside the rules.
    expect(list).not.toHaveTextContent('the sheet has 7 1st');
    // The next test reads its own records again.
    useSourcesStore.setState({ sources: [] });
  });
});

describe('the campaign a character follows (ADR 0086)', () => {
  it('is the joined campaign it is linked to, else the one it was built for, else none', () => {
    const joined = [
      { campaignId: 'j1', characterId: 'c1' },
      { campaignId: 'j2', characterId: null },
    ];
    const built = { campaignId: 'gm1', name: 'Sunken Keep' };
    expect(contentForCharacter({ id: 'c1', builtFor: built }, joined)).toBe('j1');
    expect(contentForCharacter({ id: 'c2', builtFor: built }, joined)).toBe('gm1');
    expect(contentForCharacter({ id: 'c2' }, joined)).toBeNull();
  });

  it('checks a sheet in the content set it is given', async () => {
    render(<SheetView character={character()} contentFor="gm1" />);
    await screen.findByRole('button', { name: '2 outside of class rules' });
    expect(
      vi.mocked(window.trifold.compendium.search).mock.calls.some(([q]) => q.contentFor === 'gm1'),
    ).toBe(true);
  });
});

describe('a sheet checked before it is saved (ADR 0086)', () => {
  const built = { campaignId: 'gm7', name: 'Sunken Keep' };

  it('follows the campaign it is being made for, as the saved character will', () => {
    const sheet = character().sheet!;
    expect(
      contentForCharacter(previewCharacter('Wren', sheet, '2024', { builtFor: built }), []),
    ).toBe('gm7');
    expect(contentForCharacter(previewCharacter('Wren', sheet, '2024'), [])).toBeNull();
  });

  it('checks the builder’s review in the content set of the campaign it builds for', async () => {
    // A new sources list drops the class definitions read before.
    useSourcesStore.setState({ sources: [] });
    const search = vi.mocked(window.trifold.compendium.search);
    search.mockClear();
    render(
      <ReviewStep
        name="Wren"
        sheet={character().sheet!}
        build={log()}
        edition="2024"
        builtFor={built}
        onEdit={() => undefined}
      />,
    );
    await screen.findByRole('button', { name: '2 outside of class rules' });
    expect(search.mock.calls.length).toBeGreaterThan(0);
    expect(search.mock.calls.every(([q]) => q.contentFor === 'gm7')).toBe(true);
  });

  it('counts improvements against the build log in the review, as the saved character’s check does', async () => {
    const user = userEvent.setup();
    // An improvement taken at 2nd level, where a Fighter has none: only the log can say so.
    const build = log({ improvements: [{ level: 2, detail: '+2 str' }] });
    const findings = async () => {
      await user.click(await screen.findByRole('button', { name: '3 outside of class rules' }));
      return screen.getByTestId('class-check').textContent;
    };
    const review = render(
      <ReviewStep
        name="Tamsin"
        sheet={character().sheet!}
        build={build}
        edition="2024"
        builtFor={null}
        onEdit={() => undefined}
      />,
    );
    const inReview = await findings();
    expect(inReview).toContain('1 ability score improvement or feat taken');
    expect(inReview).toContain('The levels in the build log give none.');
    review.unmount();
    render(<SheetView character={{ ...character(), build }} />);
    expect(await findings()).toBe(inReview);
  });
});

describe('class definitions kept between sheets (ADR 0085)', () => {
  const lamplighter = () =>
    character({
      classes: [{ name: 'Lamplighter', subclass: '', level: 1 }],
      maxHp: 10,
      saves: ['dex', 'wis'],
      features: [{ id: 'f1', name: 'Kindle', from: '', text: '' }],
    });

  it('reads an open sheet’s class again when a record is edited in the compendium', async () => {
    useSourcesStore.setState({ sources: [] });
    const search = vi.mocked(window.trifold.compendium.search);
    search.mockClear();
    render(<SheetView character={lamplighter()} />);
    // Read, and nothing found: the saves are the class's own.
    await vi.waitFor(() => expect(search).toHaveBeenCalled());
    await act(async () => {
      await classDefinitions('2024', null);
    });
    expect(screen.queryByRole('button', { name: /outside of class rules/ })).toBeNull();
    // The class is edited: it gives a Charisma save now, and no Wisdom save.
    const edited = structuredClone(records[1]!) as unknown as { data: { proficiency: string } };
    edited.data.proficiency = 'Dexterity, Charisma, Insight, Perception';
    vi.mocked(window.trifold.compendium.get).mockImplementation(async (id) =>
      id === 'x1' ? (edited as unknown as CompendiumRecord) : null,
    );
    act(() =>
      useCompendiumStore.setState({ recordEdits: useCompendiumStore.getState().recordEdits + 1 }),
    );
    await userEvent.click(await screen.findByRole('button', { name: /outside of class rules/ }));
    expect(screen.getByTestId('class-check')).toHaveTextContent(
      'Wisdom save Proficiency a Lamplighter does not give: its saves are Dexterity and Charisma.',
    );
  });

  it('does not keep the SRD’s classes alone when the books could not be listed', async () => {
    useSourcesStore.setState({ sources: [] });
    const search = vi.mocked(window.trifold.compendium.search);
    const listing = search.getMockImplementation()!;
    search.mockImplementation(async (q) => {
      if (!q.sourceIds) throw new Error('index closed');
      return listing(q);
    });
    const keys = async () => (await classDefinitions('2024', null)).classes.map((c) => c.key);
    expect(await keys()).toEqual(['fighter']);
    // The listing works again: the next sheet to ask gets the book's class too.
    search.mockImplementation(listing);
    expect((await keys()).sort()).toEqual(['fighter', 'lamplighter']);
    // A whole read is kept.
    search.mockClear();
    await keys();
    expect(search).not.toHaveBeenCalled();
  });
});

describe('the GM’s answers on the sheet (ADR 0086)', () => {
  it('in a campaign, leaves the findings to the GM rather than Keep as is', async () => {
    const user = userEvent.setup();
    render(
      <SheetView character={character()} contentFor="gm1" resources={{ onChange: vi.fn() }} />,
    );
    await user.click(await screen.findByRole('button', { name: '2 outside of class rules' }));
    const list = screen.getByTestId('class-check');
    expect(list).toHaveTextContent('Your GM must approve these.');
    expect(within(list).queryByRole('button', { name: /^Keep/ })).toBeNull();
    expect(screen.getAllByTitle('Outside of class rules: your GM must approve')).toHaveLength(2);
  });

  it('shows what the GM approved apart, and keeps what they declined red', async () => {
    const user = userEvent.setup();
    render(
      <SheetView
        character={character()}
        contentFor="gm1"
        approvals={[
          { id: 'save.wis', answer: 'approved' },
          { id: 'hp.30.24', answer: 'declined' },
        ]}
      />,
    );
    await user.click(await screen.findByRole('button', { name: '1 outside of class rules' }));
    const list = screen.getByTestId('class-check');
    expect(list).toHaveTextContent('Declined by your GMMax HP 30');
    expect(list).toHaveTextContent('Approved by your GMWisdom save');
    expect(screen.getAllByTitle('Outside of class rules: declined by your GM')).toHaveLength(1);
  });

  it('gives the GM Approve and Decline, and says what was approved automatically', async () => {
    const user = userEvent.setup();
    const onAnswer = vi.fn();
    render(
      <SheetView
        character={character()}
        contentFor="gm1"
        approvals={[{ id: 'hp.30.24', answer: 'approved', auto: true }]}
        onAnswer={onAnswer}
      />,
    );
    await user.click(await screen.findByRole('button', { name: '1 outside of class rules' }));
    const list = screen.getByTestId('class-check');
    expect(list).toHaveTextContent('Approve or decline each one.');
    expect(list).toHaveTextContent('(approved automatically)');
    expect(screen.getAllByTitle('Outside of class rules: not approved yet')).toHaveLength(1);
    await user.click(within(list).getByRole('button', { name: 'Approve Wisdom save' }));
    expect(onAnswer).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'save.wis' }),
      'approved',
    );
    await user.click(within(list).getByRole('button', { name: 'Decline Max HP 30' }));
    expect(onAnswer).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'hp.30.24' }),
      'declined',
    );
  });
});

describe('options outside the campaign’s content on the sheet (ADR 0086)', () => {
  const elf = (from?: { origin: 'own'; book: string }) =>
    character({
      maxHp: 24,
      saves: ['str', 'con'],
      speciesRef: { kind: 'species', key: 'elf', name: 'Elf', ...(from ? { from } : {}) },
    });

  it('lists an option the campaign does not give as waiting for the GM', async () => {
    const user = userEvent.setup();
    render(<SheetView character={elf()} contentFor="gm1" />);
    await user.click(await screen.findByRole('button', { name: '1 outside of class rules' }));
    expect(screen.getByTestId('class-check')).toHaveTextContent(
      'Elf A species that is not in this campaign’s Player Character Content. (waiting for your GM)',
    );
  });

  it('leaves a player’s own book unchecked on the GM’s side, where the setting allows it', async () => {
    const user = userEvent.setup();
    render(
      <SheetView
        character={elf({ origin: 'own', book: 'Book B' })}
        contentFor="gm1"
        sharedBy="Sam"
        onAnswer={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole('button', { name: 'Class rules not checked' }));
    expect(screen.getByTestId('class-check')).toHaveTextContent(
      'Not checkedElf From Sam’s own copy of Book B: not checked.',
    );
  });
});
