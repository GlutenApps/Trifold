import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHARACTER_SCHEMA_VERSION, Sheet, type Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useSourcesStore } from '../../stores/sourcesStore';
import {
  levelUpRecords,
  mockCompendium,
  weaponRecord as weapon,
  withExtra,
} from '../../test/builderFixtures';
import { SheetView } from './SheetView';

const fighter = (): Character => ({
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K1',
  name: 'Tamsin',
  kind: 'trifold',
  edition: '2024',
  numbers: {
    classText: '',
    level: 1,
    maxHp: 12,
    ac: 10,
    initiativeBonus: 0,
    speed: 30,
    passives: { perception: 10, insight: 10, investigation: 10 },
    saves: {},
  },
  sheet: Sheet.parse({
    classes: [{ name: 'Fighter', level: 1 }],
    abilities: { str: 16, dex: 13, con: 14, int: 8, wis: 12, cha: 10 },
    maxHp: 12,
    features: [
      {
        id: 'wm',
        name: 'Weapon Mastery',
        from: 'Fighter 1',
        text: 'Weapons mastered: Longsword, Dagger\n\nYour training with weapons…',
      },
      { id: 'sw', name: 'Second Wind', from: 'Fighter 1' },
    ],
  }),
  build: {
    edition: '2024',
    class: { kind: 'class', key: 'fighter', name: 'Fighter' },
    size: 'Medium',
    classSkills: [],
    hitPoints: [12],
    improvements: [],
    picks: [
      { level: 1, feature: 'Weapon Mastery', option: 'Longsword' },
      { level: 1, feature: 'Weapon Mastery', option: 'Dagger' },
    ],
  },
  notes: '',
  createdAt: '2026-12-12T00:00:00.000Z',
  updatedAt: '2026-12-12T00:00:00.000Z',
});

const change = vi.fn();

beforeEach(() => {
  change.mockReset();
  useSourcesStore.setState({ sources: [] });
  useCharacterStore.setState({ change } as never);
  mockCompendium(() => [
    withExtra(levelUpRecords[0]!, { 'table:Weapon Mastery': ['3'] }),
    weapon('w1', 'Longsword', ['V', 'M']),
    weapon('w2', 'Dagger', ['F', 'L']),
    weapon('w3', 'Rapier', ['F', 'M']),
  ]);
});

describe('changing a class choice on the sheet (ADR 0085)', () => {
  it('changes one weapon mastery for another, in the sheet and the log', async () => {
    const user = userEvent.setup();
    render(<SheetView character={fighter()} resources={{ onChange: () => undefined }} />);
    await user.click(screen.getByRole('tab', { name: 'Features' }));
    const button = await screen.findByRole('button', { name: 'Change Weapon Mastery' });
    expect(button).toHaveAttribute(
      'title',
      'Change a weapon: the rules allow it after a Long Rest',
    );
    // Second Wind is no choice: nothing to change.
    expect(screen.queryByRole('button', { name: 'Change Second Wind' })).toBeNull();
    await user.click(button);
    const editor = screen.getByRole('group', { name: 'Change Weapon Mastery' });
    const replace = await within(editor).findByRole('combobox', {
      name: 'Weapon Mastery: the weapon to replace',
    });
    const withWhat = within(editor).getByRole('combobox', {
      name: 'Weapon Mastery: the new weapon',
    });
    // Only weapons not mastered already.
    expect([...withWhat.querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'Choose one…',
      'Rapier',
    ]);
    const apply = within(editor).getByRole('button', { name: 'Change' });
    expect(apply).toBeDisabled();
    await user.selectOptions(replace, 'Dagger');
    await user.selectOptions(withWhat, 'Rapier');
    await user.click(apply);
    expect(change).toHaveBeenCalledTimes(1);
    const [id, patch] = change.mock.calls[0]! as [string, Partial<Character>];
    expect(id).toBe('K1');
    expect(patch.sheet!.features[0]!.text).toBe(
      'Weapons mastered: Longsword, Rapier\n\nYour training with weapons…',
    );
    expect(patch.build!.picks).toEqual([
      { level: 1, feature: 'Weapon Mastery', option: 'Longsword' },
      { level: 1, feature: 'Weapon Mastery', option: 'Rapier' },
    ]);
    expect(screen.queryByRole('group', { name: 'Change Weapon Mastery' })).toBeNull();
  });

  it('offers no Change on a sheet that cannot be changed', async () => {
    const user = userEvent.setup();
    render(<SheetView character={fighter()} />);
    await user.click(screen.getByRole('tab', { name: 'Features' }));
    await screen.findByText('Weapon Mastery');
    expect(screen.queryByRole('button', { name: 'Change Weapon Mastery' })).toBeNull();
  });
});
