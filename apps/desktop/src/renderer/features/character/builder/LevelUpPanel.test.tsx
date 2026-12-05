import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Sheet, type Character, type CharacterBuild, type CompendiumRecord } from '@trifold/schema';
import { useSourcesStore } from '../../../stores/sourcesStore';
import { LevelUpPanel } from './LevelUpPanel';

const header = { schemaVersion: 1, sourceId: 'srd-2024', edition: '2024', tags: [] };
const feature = (name: string, text: string) => ({
  name,
  text,
  optional: false,
  rolls: [],
  modifiers: [],
});

/** SRD-text records, as the snapshot holds them. */
const records = [
  {
    ...header,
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
        {
          level: 3,
          scoreImprovement: false,
          features: [feature('Fighter Subclass', 'You gain a Fighter subclass.')],
          counters: [],
        },
        {
          level: 4,
          scoreImprovement: true,
          features: [feature('Ability Score Improvement', 'You gain the ASI feat.')],
          counters: [],
        },
      ],
      extra: { casterType: ['NONE'], primaryAbility: ['Strength'], equipment: [] },
    },
  },
  {
    ...header,
    id: 'c2',
    kind: 'class',
    key: 'champion',
    name: 'Champion',
    displayName: 'Champion',
    data: {
      levels: [
        {
          level: 3,
          scoreImprovement: false,
          features: [feature('Improved Critical', 'A Critical Hit on a 19 or 20.')],
          counters: [],
        },
      ],
      extra: { subclassOf: ['Fighter'] },
    },
  },
  {
    ...header,
    id: 'f1',
    kind: 'feat',
    key: 'alert',
    name: 'Alert',
    displayName: 'Alert',
    data: { text: 'You gain a bonus to Initiative.', rolls: [], modifiers: [], extra: {} },
  },
  {
    ...header,
    id: 'f2',
    kind: 'feat',
    key: 'grappler',
    name: 'Grappler',
    displayName: 'Grappler',
    data: {
      prerequisite: 'Level 4+, Strength or Dexterity 13+',
      text: 'Ability Score Increase. Increase your Strength or Dexterity score by 1, to a maximum of 20.',
      rolls: [],
      modifiers: [],
      extra: {},
    },
  },
] as unknown as CompendiumRecord[];

const opt = (name: string, text: string) => ({ ...feature(name, text), optional: true });
/**
 * A Fighter from an imported book, written the XML way (ADR 0085, DATA-FORMATS.md §2.12): its
 * own features under a level prefix, a choice with two options, and a counter. The book, the
 * choice and every text are made up.
 */
const bookFighter = {
  schemaVersion: 1,
  sourceId: 'xml-1',
  sourceBook: 'Test Book',
  edition: '2024',
  tags: [],
  id: 'x1',
  kind: 'class',
  key: 'fighter',
  name: 'Fighter [5.5e]',
  displayName: 'Fighter',
  data: {
    hd: 10,
    proficiency: 'Strength, Constitution, Athletics, Perception',
    numSkills: 2,
    levels: [
      {
        level: 1,
        scoreImprovement: false,
        features: [feature('Level 1: Second Wind', 'Heal yourself.')],
        counters: [],
      },
      {
        level: 2,
        scoreImprovement: false,
        features: [
          feature('Level 2: Action Surge', 'One more action.'),
          feature('Level 2: Stance', 'Pick a stance.'),
          opt('Level 2: Stance: Guarded', 'Stand firm.'),
          opt('Level 2: Stance: Bold', 'Press on.'),
        ],
        counters: [{ name: 'Action Surge', value: 1, reset: 'S' }],
      },
      {
        level: 3,
        scoreImprovement: false,
        features: [feature('Level 3: Fighter Subclass', 'Choose a subclass.')],
        counters: [],
      },
    ],
    extra: {},
  },
} as unknown as CompendiumRecord;

let shown: CompendiumRecord[] = records;

const build: CharacterBuild = {
  edition: '2024',
  class: { kind: 'class', key: 'fighter', name: 'Fighter' },
  background: { kind: 'background', key: 'soldier', name: 'Soldier' },
  species: { kind: 'species', key: 'human', name: 'Human' },
  size: 'Medium',
  abilityMethod: 'standard',
  baseScores: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
  increase: { plus2: 'str', plus1: 'con' },
  classSkills: [],
  hitPoints: [7],
  improvements: [],
};
const character = (level: number): Character => ({
  schemaVersion: 1,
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
    classes: [{ name: 'Fighter', level }],
    abilities: { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10 },
    maxHp: 19,
  }),
  build,
  notes: '',
  createdAt: '2026-11-23T00:00:00.000Z',
  updatedAt: '2026-11-23T00:00:00.000Z',
});

beforeEach(() => {
  shown = records;
  // A new list of sources forgets the class definitions read for the last test.
  useSourcesStore.setState({ sources: [] });
  vi.mocked(window.trifold.compendium.search).mockImplementation(async (q) => ({
    rows: shown
      .filter((r) => r.kind === q.kind && (!q.sourceIds || q.sourceIds.includes(r.sourceId)))
      .map((r) => ({ id: r.id, sourceId: r.sourceId }) as never),
    total: 0,
    tookMs: 0,
  }));
  vi.mocked(window.trifold.compendium.get).mockImplementation(
    async (id) => shown.find((r) => r.id === id) ?? null,
  );
});

describe('Level up (docs/BUILDER.md)', () => {
  it('takes the subclass at its level, with fixed hit points', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={character(2)} onApply={onApply} onClose={() => undefined} />);
    expect(await screen.findByText('Level up to Fighter 3')).toBeInTheDocument();
    // d10 fixed is 6, plus Con +2.
    expect(screen.getByTestId('levelup-hp')).toHaveTextContent('+8 HP, 27 in all');
    const apply = screen.getByRole('button', { name: 'Level up' });
    expect(apply).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Subclass' }), 'champion');
    expect(screen.getByText(/New features: Improved Critical/)).toBeInTheDocument();
    await user.click(apply);
    const [sheet, next] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.classes[0]).toMatchObject({ level: 3, subclass: 'Champion' });
    expect(sheet.maxHp).toBe(27);
    expect(next.hitPoints).toEqual([7, 8]);
  });

  it('asks for an improvement or a feat at an ASI level', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={character(3)} onApply={onApply} onClose={() => undefined} />);
    await screen.findByText('Level up to Fighter 4');
    const apply = screen.getByRole('button', { name: 'Level up' });
    expect(apply).toBeDisabled();
    await user.click(screen.getByRole('radio', { name: 'A feat' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Feat' }), 'alert');
    await user.click(apply);
    const [sheet] = onApply.mock.calls[0]! as [Sheet];
    expect(sheet.features.map((f) => f.name)).toEqual(['Alert']);
  });

  it('counts a higher Constitution for every level (ADR 0085)', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={character(3)} onApply={onApply} onClose={() => undefined} />);
    await screen.findByText('Level up to Fighter 4');
    expect(screen.getByTestId('levelup-hp')).toHaveTextContent('+8 HP, 27 in all');
    await user.selectOptions(screen.getByRole('combobox', { name: 'First ability' }), 'con');
    // Con 15 to 17: +2 to +3, one more for each of the four levels.
    expect(screen.getByTestId('levelup-hp')).toHaveTextContent(
      '+12 HP (4 from the higher Constitution), 31 in all',
    );
    await user.click(screen.getByRole('button', { name: 'Level up' }));
    const [sheet] = onApply.mock.calls[0]! as [Sheet];
    expect(sheet.abilities.con).toBe(17);
    expect(sheet.maxHp).toBe(31);
  });

  it('asks which ability a feat’s own +1 raises (ADR 0085)', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={character(3)} onApply={onApply} onClose={() => undefined} />);
    await screen.findByText('Level up to Fighter 4');
    await user.click(screen.getByRole('radio', { name: 'A feat' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Feat' }), 'grappler');
    const apply = screen.getByRole('button', { name: 'Level up' });
    expect(apply).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'The feat’s +1' }), 'dex');
    await user.click(apply);
    const [sheet, next] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.abilities.dex).toBe(14);
    expect(sheet.features.map((f) => f.name)).toEqual(['Grappler']);
    expect(next.improvements).toEqual([{ level: 4, detail: 'Grappler (+1 dex)' }]);
  });

  it('rolls hit points when asked', async () => {
    const user = userEvent.setup();
    render(
      <LevelUpPanel character={character(3)} onApply={() => undefined} onClose={() => undefined} />,
    );
    await screen.findByText('Level up to Fighter 4');
    await user.click(screen.getByRole('radio', { name: /Roll d10/ }));
    expect(screen.queryByTestId('levelup-hp')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Roll' }));
    expect(screen.getByTestId('levelup-hp')).toHaveTextContent(/^\+\d+ HP/);
  });

  it('asks for an SRD class’s choice: one more weapon mastery, not one taken (ADR 0085)', async () => {
    const weapon = (id: string, name: string, properties: string[]) => ({
      ...header,
      id,
      kind: 'item',
      key: name.toLowerCase(),
      name,
      displayName: name,
      data: {
        typeCode: 'M',
        magic: false,
        dmg1: '1d8',
        properties,
        rolls: [],
        modifiers: [],
        extra: {},
      },
    });
    const fighter = records[0] as CompendiumRecord & { data: { extra: Record<string, string[]> } };
    shown = [
      {
        ...fighter,
        data: {
          ...fighter.data,
          extra: { ...fighter.data.extra, 'table:Weapon Mastery': ['3', '3', '3', '4'] },
        },
      } as CompendiumRecord,
      ...records.slice(1),
      weapon('w1', 'Longsword', ['V', 'M']),
      weapon('w2', 'Rapier', ['F', 'M']),
    ] as CompendiumRecord[];
    const c = character(3);
    c.build = { ...build, picks: [{ level: 1, feature: 'Weapon Mastery', option: 'Longsword' }] };
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={c} onApply={onApply} onClose={() => undefined} />);
    await screen.findByText('Level up to Fighter 4');
    const mastery = screen.getByRole('combobox', { name: 'Weapon Mastery' });
    expect([...mastery.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Choose a weapon…',
      'Rapier',
    ]);
    await user.selectOptions(mastery, 'Rapier');
    await user.selectOptions(screen.getByRole('combobox', { name: 'First ability' }), 'dex');
    await user.click(screen.getByRole('button', { name: 'Level up' }));
    const [sheet, next] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.features.find((f) => f.name === 'Weapon Mastery')?.text).toBe(
      'Weapons mastered: Rapier',
    );
    expect(next.picks).toEqual([
      { level: 1, feature: 'Weapon Mastery', option: 'Longsword' },
      { level: 4, feature: 'Weapon Mastery', option: 'Rapier' },
    ]);
  });
});

describe('Level up for every character (ADR 0085 §4)', () => {
  const imported = (): Character => {
    const c = character(1);
    return {
      ...c,
      build: undefined,
      sheet: Sheet.parse({
        classes: [{ name: 'Fighter', level: 1 }],
        abilities: { str: 17, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
        maxHp: 12,
        features: [{ id: 'a', name: 'Second Wind', from: 'Fighter 1' }],
      }),
    };
  };

  it('levels a character with no log from a book’s class: a pick, limited uses, its book', async () => {
    shown = [...records, bookFighter];
    const onApply = vi.fn();
    const user = userEvent.setup();
    render(<LevelUpPanel character={imported()} onApply={onApply} onClose={() => {}} />);
    expect(await screen.findByText('Level up to Fighter 2')).toBeInTheDocument();
    expect(screen.getByText('Test Book')).toBeInTheDocument();
    expect(screen.getByText('New features: Action Surge, Stance')).toBeInTheDocument();
    const apply = screen.getByRole('button', { name: 'Level up' });
    expect(apply).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Stance' }), 'Guarded');
    await user.click(apply);
    const [sheet, build] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.features.map((f) => [f.name, f.uses?.max ?? null])).toEqual([
      ['Second Wind', null],
      ['Action Surge', 1],
      ['Stance', null],
      ['Stance: Guarded', null],
    ]);
    expect(build).toMatchObject({
      class: { kind: 'class', key: 'fighter', name: 'Fighter' },
      asImported: { level: 1, maxHp: 12 },
      hitPoints: [8],
      picks: [{ level: 2, feature: 'Stance', option: 'Guarded' }],
    });
  });

  it('says why when no book defines the class', async () => {
    const c = imported();
    const tinkerer = {
      ...c,
      sheet: { ...c.sheet!, classes: [{ name: 'Tinkerer', subclass: '', level: 1 }] },
    };
    render(<LevelUpPanel character={tinkerer} onApply={() => {}} onClose={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Level up needs the Tinkerer class, which isn't in this character's books.",
    );
  });
});

describe('Multiclassing (ADR 0085 item 6)', () => {
  const plainClass = (id: string, key: string, name: string, hd: number, primary: string) =>
    ({
      ...header,
      id,
      kind: 'class',
      key,
      name,
      displayName: name,
      data: {
        hd,
        proficiency: 'Dexterity, Intelligence, Acrobatics, Stealth',
        numSkills: 2,
        levels: [],
        extra: { casterType: ['NONE'], primaryAbility: [primary], equipment: [] },
      },
    }) as unknown as CompendiumRecord;

  it('takes a first level in a new class the scores allow, and names what another needs', async () => {
    shown = [
      ...records,
      plainClass('c3', 'rogue', 'Rogue', 8, 'Dexterity'),
      plainClass('c4', 'wizard', 'Wizard', 6, 'Intelligence'),
    ];
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={character(3)} onApply={onApply} onClose={() => undefined} />);
    await screen.findByText('Level up to Fighter 4');
    const into = screen.getByRole('combobox', { name: 'Level up in' });
    const wizard = [...into.querySelectorAll('option')].find((o) => o.value === 'new:wizard')!;
    expect(wizard).toBeDisabled();
    expect(wizard.textContent).toBe('Wizard 1 (needs Wizard: Intelligence 13)');
    await user.selectOptions(into, 'new:rogue');
    expect(screen.getByText('Level up to Rogue 1')).toBeInTheDocument();
    expect(screen.getByTestId('levelup-new-class')).toHaveTextContent(
      'A new class gives only some of its starting proficiencies',
    );
    // d8 fixed is 5, plus Con +2.
    expect(screen.getByTestId('levelup-hp')).toHaveTextContent('+7 HP');
    await user.click(screen.getByRole('button', { name: 'Level up' }));
    const [sheet, next] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.classes.map((c) => [c.name, c.level])).toEqual([
      ['Fighter', 3],
      ['Rogue', 1],
    ]);
    expect(next).toMatchObject({
      class: { key: 'fighter' },
      classes: [{ class: { key: 'rogue', name: 'Rogue' } }],
      levelClasses: ['fighter', 'rogue'],
    });
  });

  it('asks for a new roll when the class changes: one class’s die is not another’s', async () => {
    shown = [...records, plainClass('c3', 'rogue', 'Rogue', 8, 'Dexterity')];
    const user = userEvent.setup();
    render(
      <LevelUpPanel character={character(3)} onApply={() => undefined} onClose={() => undefined} />,
    );
    await screen.findByText('Level up to Fighter 4');
    await user.click(screen.getByRole('radio', { name: /Roll d10/ }));
    await user.click(screen.getByRole('button', { name: 'Roll' }));
    expect(screen.getByTestId('levelup-hp')).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Level up in' }), 'new:rogue');
    expect(screen.getByRole('radio', { name: /Roll d8/ })).toBeChecked();
    expect(screen.queryByTestId('levelup-hp')).toBeNull();
    expect(screen.getByRole('button', { name: 'Level up' })).toBeDisabled();
  });

  it('asks once which class a sheet with several started in, and keeps the answer', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    const c: Character = {
      ...character(3),
      build: undefined,
      sheet: Sheet.parse({
        classes: [
          { name: 'Wizard', subclass: '', level: 1 },
          { name: 'Fighter', subclass: '', level: 3 },
        ],
        abilities: { str: 17, dex: 13, con: 15, int: 13, wis: 12, cha: 10 },
        maxHp: 30,
      }),
    };
    render(<LevelUpPanel character={c} onApply={onApply} onClose={() => undefined} />);
    expect(await screen.findByText('Which class did this character start in?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Level up' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Fighter 3' }));
    expect(screen.getByText('Level up to Fighter 4')).toBeInTheDocument();
    // The Wizard is on the sheet but in none of its books.
    const into = screen.getByRole('combobox', { name: 'Level up in' });
    expect(into.querySelector('option[value="row:0"]')).toBeDisabled();
    await user.selectOptions(screen.getByRole('combobox', { name: 'First ability' }), 'dex');
    await user.click(screen.getByRole('button', { name: 'Level up' }));
    const [sheet, next] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.classes.map((r) => r.level)).toEqual([1, 4]);
    expect(next).toMatchObject({
      class: { key: 'fighter' },
      classes: [{ class: { name: 'Wizard' } }],
      asImported: { level: 4, maxHp: 30 },
      levelClasses: ['fighter'],
    });
  });
});
