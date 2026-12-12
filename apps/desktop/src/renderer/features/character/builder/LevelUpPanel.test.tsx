import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHARACTER_SCHEMA_VERSION,
  Sheet,
  type Character,
  type CharacterBuild,
  type CompendiumRecord,
} from '@trifold/schema';
import { useRollLogStore } from '../../../stores/rollLogStore';
import { useSourcesStore } from '../../../stores/sourcesStore';
import { useTableRollStore } from '../../../stores/tableRollStore';
import {
  bookFighter,
  bookLamplighter,
  levelUpRecords as records,
  mockCompendium,
  plainClass,
  record,
  weaponRecord as weapon,
  withExtra,
} from '../../../test/builderFixtures';
import { LevelUpPanel } from './LevelUpPanel';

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
  mockCompendium(() => shown);
});

describe('Level up (docs/BUILDER.md)', () => {
  it('says a failed read of the class rules in a banner, with Close', async () => {
    vi.mocked(window.trifold.compendium.search).mockRejectedValue(new Error('the index is closed'));
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<LevelUpPanel character={character(2)} onApply={() => undefined} onClose={onClose} />);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveClass('banner', 'error');
    expect(alert).toHaveTextContent('Level up could not read the class rules: the index is closed');
    await user.click(within(alert).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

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

  it('rolls the level’s hit points with the app’s dice and logs it here for the character', async () => {
    useRollLogStore.setState({ entries: [] });
    // Table rolls on, with a table to ask: the roll is still made and logged here.
    const send = vi.fn();
    useTableRollStore.setState({ mode: 'table', send });
    // Half way up a d10 is a 6; Con 15 adds 2.
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const user = userEvent.setup();
      render(
        <LevelUpPanel
          character={character(3)}
          onApply={() => undefined}
          onClose={() => undefined}
        />,
      );
      await screen.findByText('Level up to Fighter 4');
      await user.click(screen.getByRole('radio', { name: /Roll d10/ }));
      await user.click(screen.getByRole('button', { name: 'Roll' }));
      expect(screen.getByRole('button', { name: 'Rolled 6: roll again' })).toBeInTheDocument();
      expect(screen.getByTestId('levelup-hp')).toHaveTextContent('+8 HP');
      expect(send).not.toHaveBeenCalled();
      const entries = useRollLogStore.getState().entries;
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        kind: 'dice',
        label: 'Hit points, Fighter level 4: 1d10',
        expression: '1d10',
        total: 6,
        faces: '1d10: 6',
        source: 'pool',
        actor: 'Tamsin',
      });
    } finally {
      random.mockRestore();
      useTableRollStore.setState({ mode: 'table', send: null });
    }
  });

  it('asks for an SRD class’s choice: one more weapon mastery, not one taken (ADR 0085)', async () => {
    shown = [
      withExtra(records[0]!, { 'table:Weapon Mastery': ['3', '3', '3', '4'] }),
      ...records.slice(1),
      weapon('w1', 'Longsword', ['V', 'M']),
      weapon('w2', 'Rapier', ['F', 'M']),
    ];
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

describe('a subclass’s own choices (ADR 0085)', () => {
  it('asks a Champion for another Fighting Style, not the one taken', async () => {
    const style = (id: string, name: string) =>
      record({
        sourceId: 'srd-2024',
        edition: '2024',
        id,
        kind: 'feat',
        key: name.toLowerCase(),
        name,
        displayName: name,
        data: {
          prerequisite: 'Fighting Style Feature',
          text: `${name}.`,
          rolls: [],
          modifiers: [],
          extra: {},
        },
      });
    shown = [
      ...records.map((r) =>
        r.kind === 'class' && r.key === 'champion'
          ? record({
              ...r,
              data: {
                ...r.data,
                levels: [
                  ...r.data.levels,
                  {
                    level: 7,
                    scoreImprovement: false,
                    features: [
                      {
                        name: 'Additional Fighting Style',
                        text: 'You gain another Fighting Style feat of your choice.',
                        optional: false,
                      },
                    ],
                    counters: [],
                  },
                ],
              },
            })
          : r,
      ),
      style('fs1', 'Defense'),
      style('fs2', 'Archery'),
    ];
    const c = character(6);
    c.sheet = { ...c.sheet!, classes: [{ name: 'Fighter', subclass: 'Champion', level: 6 }] };
    c.build = {
      ...build,
      subclass: { kind: 'class', key: 'champion', name: 'Champion' },
      picks: [{ level: 1, feature: 'Fighting Style', option: 'Defense' }],
    };
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={c} onApply={onApply} onClose={() => undefined} />);
    await screen.findByText('Level up to Fighter 7');
    const extra = screen.getByRole('combobox', { name: 'Additional Fighting Style' });
    expect([...extra.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Choose one…',
      'Archery',
    ]);
    const apply = screen.getByRole('button', { name: 'Level up' });
    expect(apply).toBeDisabled();
    await user.selectOptions(extra, 'Archery');
    await user.click(apply);
    const [sheet, next] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(
      sheet.features.find((f) => f.name === 'Additional Fighting Style: Archery'),
    ).toMatchObject({
      ref: { kind: 'feat', key: 'archery' },
    });
    expect(next.picks).toContainEqual({
      level: 7,
      feature: 'Additional Fighting Style',
      option: 'Archery',
    });
  });
});

describe('changing a choice at Level up (ADR 0085)', () => {
  it('offers a Fighter’s Fighting Style for another, keeping it unless one is picked', async () => {
    const style = (id: string, name: string) =>
      record({
        sourceId: 'srd-2024',
        edition: '2024',
        id,
        kind: 'feat',
        key: name.toLowerCase(),
        name,
        displayName: name,
        data: {
          prerequisite: 'Fighting Style Feature',
          text: `${name}.`,
          rolls: [],
          modifiers: [],
          extra: {},
        },
      });
    shown = [...records, style('fs1', 'Defense'), style('fs2', 'Archery')];
    const c = character(4);
    c.sheet = {
      ...c.sheet!,
      features: [
        {
          id: 'fs',
          name: 'Fighting Style: Defense',
          from: 'Fighter 1',
          text: 'Defense.',
          ref: { kind: 'feat', key: 'defense', name: 'Defense' },
        },
      ],
    };
    c.build = { ...build, picks: [{ level: 1, feature: 'Fighting Style', option: 'Defense' }] };
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={c} onApply={onApply} onClose={() => undefined} />);
    await screen.findByText('Level up to Fighter 5');
    const replace = screen.getByRole('combobox', { name: 'Replace Fighting Style' });
    expect([...replace.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Keep Defense',
      'Archery',
    ]);
    // Kept, it needs nothing: Level up is ready.
    expect(screen.getByRole('button', { name: 'Level up' })).toBeEnabled();
    await user.selectOptions(replace, 'Archery');
    await user.click(screen.getByRole('button', { name: 'Level up' }));
    const [sheet, next] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.features.find((f) => f.id === 'fs')).toMatchObject({
      name: 'Fighting Style: Archery',
      text: 'Archery.',
      ref: { kind: 'feat', key: 'archery' },
    });
    expect(next.picks).toEqual([{ level: 1, feature: 'Fighting Style', option: 'Archery' }]);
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
    // The multiclass rules' proficiencies (ADR 0085 item 6), with the skill to pick from the
    // class's list.
    expect(screen.getByTestId('levelup-new-class')).toHaveTextContent(
      "Light armor, Thieves' Tools, one skill from the Rogue's list. A new class gives only these",
    );
    // d8 fixed is 5, plus Con +2.
    expect(screen.getByTestId('levelup-hp')).toHaveTextContent('+7 HP');
    expect(screen.getByRole('button', { name: 'Level up' })).toBeDisabled();
    const skill = screen.getByRole('combobox', { name: 'Skill from Rogue' });
    expect([...skill.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Choose…',
      'Acrobatics',
      'Stealth',
    ]);
    await user.selectOptions(skill, 'stealth');
    await user.click(screen.getByRole('button', { name: 'Level up' }));
    const [sheet, next] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.skills.stealth).toBe('proficient');
    expect(sheet.otherProficiencies).toBe("Armor: Light armor. Tools: Thieves' Tools.");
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

  it('asks a new class’s instrument, and says a book’s own class is added by hand', async () => {
    shown = [
      ...records,
      plainClass('c3', 'bard', 'Bard', 8, 'Dexterity'),
      plainClass('c5', 'lamplighter', 'Lamplighter', 8, 'Dexterity'),
    ];
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<LevelUpPanel character={character(3)} onApply={onApply} onClose={() => undefined} />);
    await screen.findByText('Level up to Fighter 4');
    const into = screen.getByRole('combobox', { name: 'Level up in' });
    await user.selectOptions(into, 'new:lamplighter');
    expect(screen.getByTestId('levelup-new-class')).toHaveTextContent(
      'as its book says: add them on the sheet',
    );
    await user.selectOptions(into, 'new:bard');
    // A Bard's skill is any skill.
    await user.selectOptions(screen.getByRole('combobox', { name: 'Skill from Bard' }), 'history');
    expect(screen.getByRole('button', { name: 'Level up' })).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Musical instrument from Bard' }), 'Lute');
    await user.click(screen.getByRole('button', { name: 'Level up' }));
    const [sheet] = onApply.mock.calls[0]! as [Sheet];
    expect(sheet.skills.history).toBe('proficient');
    expect(sheet.otherProficiencies).toBe('Armor: Light armor. Tools: Lute.');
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

  describe('spell slots outside the multiclass rules', () => {
    const wizardClass = withExtra(plainClass('c4', 'wizard', 'Wizard', 6, 'Intelligence'), {
      casterType: ['FULL'],
    });
    const ref = (key: string, name: string) => ({ kind: 'class' as const, key, name });
    const twoClasses = (first: [string, string, number], second: [string, string, number]) => {
      const c = character(1);
      return {
        ...c,
        build: {
          ...build,
          class: ref(first[0], first[1]),
          classes: [{ class: ref(second[0], second[1]) }],
        },
        sheet: Sheet.parse({
          classes: [
            { name: first[1], level: first[2] },
            { name: second[1], level: second[2] },
          ],
          abilities: { str: 13, dex: 13, con: 14, int: 13, wis: 13, cha: 10 },
          maxHp: 24,
          slots: [5, 1],
        }),
      };
    };

    it('says the slots stay as they are beside a book class with its own table, and keeps them', async () => {
      shown = [...records, bookLamplighter, wizardClass];
      const user = userEvent.setup();
      const onApply = vi.fn();
      render(
        <LevelUpPanel
          character={twoClasses(['lamplighter', 'Lamplighter', 3], ['wizard', 'Wizard', 1])}
          onApply={onApply}
          onClose={() => undefined}
        />,
      );
      await screen.findByText('Level up to Lamplighter 4');
      const banner = screen.getByTestId('levelup-slots-by-hand');
      expect(banner).toHaveClass('banner', 'warn');
      expect(banner).toHaveTextContent(
        'Spell slots stay as they are. Lamplighter’s spells follow its book’s own table, and the multiclass rules don’t say how that counts, so set the slots from your book.',
      );
      expect(within(banner).queryByRole('button')).toBeNull();
      // Level up still works, and leaves the slots alone.
      await user.click(screen.getByRole('button', { name: 'Level up' }));
      const [sheet] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
      expect(sheet.classes.map((r) => [r.name, r.level])).toEqual([
        ['Lamplighter', 4],
        ['Wizard', 1],
      ]);
      expect(sheet.slots).toEqual([5, 1]);
    });

    it('says nothing for an ordinary multiclass character', async () => {
      const paladinClass = withExtra(plainClass('c5', 'paladin', 'Paladin', 10, 'Strength'), {
        casterType: ['HALF'],
      });
      shown = [...records, wizardClass, paladinClass];
      const user = userEvent.setup();
      const onApply = vi.fn();
      render(
        <LevelUpPanel
          character={twoClasses(['paladin', 'Paladin', 2], ['wizard', 'Wizard', 1])}
          onApply={onApply}
          onClose={() => undefined}
        />,
      );
      await screen.findByText('Level up to Paladin 3');
      expect(screen.queryByTestId('levelup-slots-by-hand')).toBeNull();
      await user.selectOptions(screen.getByRole('combobox', { name: 'Level up in' }), 'row:1');
      expect(screen.getByText('Level up to Wizard 2')).toBeInTheDocument();
      expect(screen.queryByTestId('levelup-slots-by-hand')).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Level up' }));
      const [sheet] = onApply.mock.calls[0]! as [Sheet, CharacterBuild];
      // Wizard 2 and half of Paladin 2: three caster levels, [4, 2].
      expect(sheet.slots).toEqual([4, 2]);
    });
  });
});
