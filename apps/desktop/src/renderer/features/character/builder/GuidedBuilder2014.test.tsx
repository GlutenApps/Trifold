import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHARACTER_SCHEMA_VERSION,
  type Character,
  type CharacterBuild,
  type Sheet,
} from '@trifold/schema';
import { blankSheet } from '@trifold/rules';
import { useCharacterStore } from '../../../stores/characterStore';
import { builderRecords2014, mockCompendium } from '../../../test/builderFixtures';
import { CharactersPage } from '../CharactersPage';
import { GuidedBuilder2014 } from './GuidedBuilder2014';
import { LevelUpPanel } from './LevelUpPanel';

/** The 2014 guided builder (docs/BUILDER.md, phase 8), on SRD 5.1 records as the snapshot holds them. */

beforeEach(() => {
  mockCompendium(() => builderRecords2014);
});

describe('GuidedBuilder2014', () => {
  it('builds a 2014 cleric: domain at 1st level, a subrace, the race’s increases, and spells', async () => {
    const user = userEvent.setup();
    const onFinish = vi.fn();
    render(<GuidedBuilder2014 name="Odessa" onCancel={() => undefined} onFinish={onFinish} />);
    const builder = await screen.findByTestId('guided-builder');
    expect(builder).toHaveTextContent('2014 rules');

    await user.click(within(builder).getByRole('radio', { name: /^Cleric/ }));
    const next = within(builder).getByRole('button', { name: 'Next' });
    await user.click(within(builder).getByRole('checkbox', { name: 'Insight' }));
    await user.click(within(builder).getByRole('checkbox', { name: 'Medicine' }));
    // The cleric takes its domain at 1st level.
    expect(next).toBeDisabled();
    await user.selectOptions(
      within(builder).getByRole('combobox', { name: 'Subclass' }),
      'life domain',
    );
    await user.click(next);

    await user.click(within(builder).getByRole('radio', { name: /^Dwarf/ }));
    expect(within(builder).getByRole('radio', { name: /Hill Dwarf/ })).toBeChecked();
    expect(within(builder).getByRole('textbox', { name: 'Languages' })).toHaveValue(
      'You can speak, read, and write Common and Dwarvish.',
    );
    await user.click(next);

    await user.click(within(builder).getByRole('radio', { name: /^Acolyte/ }));
    await user.click(next);

    for (const [ability, value] of [
      ['Strength', '14'],
      ['Dexterity', '10'],
      ['Constitution', '13'],
      ['Intelligence', '8'],
      ['Wisdom', '15'],
      ['Charisma', '12'],
    ] as const) {
      // Standard array: an option's text is the score.
      await user.selectOptions(within(builder).getByRole('combobox', { name: ability }), value);
    }
    expect(within(builder).getByTestId('final-scores')).toHaveTextContent('CON 15 (+2)');
    expect(within(builder).getByTestId('final-scores')).toHaveTextContent('WIS 16 (+3)');
    await user.click(next);

    // Equipment: the warhammer instead of the mace; the acolyte's kit and gold.
    await user.click(within(builder).getByRole('radio', { name: 'a warhammer' }));
    expect(within(builder).getByTestId('kit-summary')).toHaveTextContent('15 GP');
    await user.click(next);

    // Spells: three cantrips known; prepared spells are Wisdom +3 plus level 1 = 4.
    expect(within(builder).getByText(/Prepared spells: choose 4/)).toBeInTheDocument();
    await user.click(within(builder).getByRole('checkbox', { name: 'Sacred Flame' }));
    await user.click(within(builder).getByRole('checkbox', { name: 'Bless' }));
    await user.click(next);

    await user.click(within(builder).getByRole('button', { name: 'Finish' }));
    await waitFor(() => expect(onFinish).toHaveBeenCalled());
    const [sheet, build] = onFinish.mock.calls[0]! as [Sheet, CharacterBuild];
    expect(sheet.species).toBe('Hill Dwarf');
    expect(sheet.classes[0]).toMatchObject({ name: 'Cleric', subclass: 'Life Domain', level: 1 });
    expect(sheet.abilities).toMatchObject({ con: 15, wis: 16 });
    expect(sheet.speed).toBe(25);
    expect(sheet.spellcastingAbility).toBe('wis');
    expect(sheet.spells.map((s) => [s.name, s.prepared])).toEqual([
      ['Sacred Flame', false],
      ['Bless', true],
    ]);
    expect(sheet.equipment.map((i) => i.name)).toEqual(
      expect.arrayContaining(['Warhammer', 'Holy symbol', 'Vestments']),
    );
    expect(sheet.features.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        'Disciple of Life',
        'Darkvision',
        'Dwarven Toughness',
        'Shelter of the Faithful',
      ]),
    );
    expect(build).toMatchObject({
      edition: '2014',
      subclass: { key: 'life domain' },
      race2014: { subrace: { key: 'hill dwarf' } },
    });
  }, 15_000);
});

describe('the 2014 builder with nothing to build from', () => {
  it('says where the bundled SRD is switched on, as the 2024 builder does', async () => {
    vi.mocked(window.trifold.compendium.search).mockResolvedValue({
      rows: [],
      total: 0,
      tookMs: 0,
    } as never);
    render(<GuidedBuilder2014 name="Wren" onCancel={() => undefined} onFinish={() => undefined} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The 2014 builder found no 2014 class or race to build from. The bundled SRD 5.1 may be switched off: switch it on under Library › Compendium › Sources › Files, or start with a blank sheet.',
    );
  });
});

describe('the 2014 builder from New character, and Level up', () => {
  it('opens when Legacy rules is chosen beside Guided builder', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([]);
    useCharacterStore.setState({ characters: [], loaded: false, building: null });
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'New character' }));
    const panel = within(screen.getByTestId('new-character'));
    await user.click(panel.getByRole('radio', { name: 'Trifold character' }));
    await user.click(panel.getByRole('radio', { name: 'Guided builder' }));
    await user.click(panel.getByRole('radio', { name: 'Legacy rules (2014)' }));
    await user.click(panel.getByRole('button', { name: 'Start building' }));
    expect(await screen.findByTestId('guided-builder')).toHaveTextContent('2014 rules');
    expect(useCharacterStore.getState().building?.edition).toBe('2014');
  });

  it('levels a 2014 character from the SRD 5.1 class', async () => {
    const character: Character = {
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      id: 'K1',
      name: 'Odessa',
      kind: 'trifold',
      edition: '2014',
      numbers: {
        classText: '',
        level: 1,
        maxHp: 10,
        ac: 10,
        initiativeBonus: 0,
        speed: 25,
        passives: { perception: 10, insight: 10, investigation: 10 },
        saves: {},
      },
      sheet: {
        ...blankSheet(),
        classes: [{ name: 'Cleric', subclass: 'Life Domain', level: 1 }],
        abilities: { str: 14, dex: 10, con: 15, int: 8, wis: 16, cha: 12 },
        maxHp: 10,
      },
      build: {
        edition: '2014',
        class: { kind: 'class', key: 'cleric', name: 'Cleric' },
        background: { kind: 'background', key: 'acolyte', name: 'Acolyte' },
        species: { kind: 'species', key: 'dwarf', name: 'Dwarf' },
        size: 'Medium',
        abilityMethod: 'standard',
        baseScores: { str: 14, dex: 10, con: 13, int: 8, wis: 15, cha: 12 },
        race2014: {
          subrace: { kind: 'species', key: 'hill dwarf', name: 'Hill Dwarf' },
          chosen: [],
        },
        classSkills: [],
        hitPoints: [],
        subclass: { kind: 'class', key: 'life domain', name: 'Life Domain' },
        improvements: [],
      },
      notes: '',
      createdAt: '2026-11-24T00:00:00.000Z',
      updatedAt: '2026-11-24T00:00:00.000Z',
    };
    render(
      <LevelUpPanel character={character} onApply={() => undefined} onClose={() => undefined} />,
    );
    expect(await screen.findByText('Level up to Cleric 2')).toBeInTheDocument();
    // d8 fixed is 5, plus Con +2.
    expect(screen.getByTestId('levelup-hp')).toHaveTextContent('+7 HP');
  });
});
