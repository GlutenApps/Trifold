import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankSheet, characterLine } from '@trifold/rules';
import { CHARACTER_SCHEMA_VERSION, type Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { CharactersPage } from './CharactersPage';

const now = '2026-11-23T00:00:00.000Z';
const external = (extra: Partial<Character> = {}): Character => ({
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'C1',
  name: 'Aria',
  kind: 'external',
  edition: '2024',
  numbers: {
    classText: 'Bard 4',
    level: 4,
    maxHp: 27,
    ac: 14,
    initiativeBonus: 2,
    speed: 30,
    passives: { perception: 12, insight: 13, investigation: 10 },
    saves: { dex: 4, cha: 6 },
  },
  notes: '',
  createdAt: now,
  updatedAt: now,
  ...extra,
});

/** The last character written, as main received it. */
const lastSaved = () =>
  vi.mocked(window.trifold.characters.save).mock.calls.at(-1)?.[0] as Character;

beforeEach(() => {
  useCharacterStore.setState({
    characters: [],
    loaded: false,
    openId: null,
    error: null,
    skipped: { newer: 0, unreadable: 0 },
  });
  vi.mocked(window.trifold.characters.skipped).mockResolvedValue({ newer: 0, unreadable: 0 });
  vi.mocked(window.trifold.characters.save).mockClear();
  vi.mocked(window.trifold.characters.remove).mockClear();
  vi.mocked(window.trifold.characters.list).mockResolvedValue([external()]);
});

describe('CharactersPage (ADR 0068)', () => {
  it('says when characters are left out, from a newer Trifold or damaged, and says nothing otherwise', async () => {
    const { unmount } = render(<CharactersPage />);
    await screen.findByTestId('character-row');
    expect(screen.queryByTestId('characters-skipped')).toBeNull();
    unmount();

    vi.mocked(window.trifold.characters.skipped).mockResolvedValue({ newer: 1, unreadable: 0 });
    const one = render(<CharactersPage />);
    expect(await screen.findByRole('status')).toHaveTextContent(
      '1 character was saved by a newer version of Trifold and isn’t shown. Update Trifold to open it.',
    );
    one.unmount();

    vi.mocked(window.trifold.characters.skipped).mockResolvedValue({ newer: 3, unreadable: 2 });
    render(<CharactersPage />);
    await waitFor(() =>
      expect(screen.getByTestId('characters-skipped')).toHaveTextContent(
        '3 characters were saved by a newer version of Trifold and aren’t shown. Update Trifold to open them. 2 character files couldn’t be read and aren’t shown. They’re still in the Library folder.',
      ),
    );
  });

  it('lists characters with their table numbers', async () => {
    render(<CharactersPage />);
    const row = await screen.findByTestId('character-row');
    expect(row).toHaveTextContent('Aria');
    expect(row).toHaveTextContent('Bard 4 · AC 14 · 27 HP');
    expect(row).toHaveTextContent('External');
    expect(characterLine(external({ numbers: { ...external().numbers, classText: '' } }))).toBe(
      'Level 4 · AC 14 · 27 HP',
    );
  });

  it('adds a picture from the card, and takes it off', async () => {
    const user = userEvent.setup();
    const { container } = render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Add a picture of Aria' }));
    await waitFor(() =>
      expect(lastSaved()?.portrait).toBe('characters/portraits/01J0000000000000000000PICT.png'),
    );
    expect(container.querySelector('.card-picture img')).toHaveAttribute(
      'src',
      'trifold-media://library/characters/portraits/01J0000000000000000000PICT.png',
    );
    await user.click(screen.getByRole('button', { name: 'Remove the picture of Aria' }));
    await waitFor(() => expect(lastSaved()).not.toHaveProperty('portrait'));
    expect(container.querySelector('.card-picture img')).toBeNull();
  });

  it('shows the picture in the character’s header too, and changes it there', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      external(),
      external({ id: 'C2', name: 'Bren', kind: 'trifold', sheet: blankSheet() }),
    ]);
    const user = userEvent.setup();
    const { container } = render(<CharactersPage />);
    // An External character: the picture leads the name and rules.
    await user.click(await screen.findByRole('button', { name: 'Open Aria' }));
    await user.click(screen.getByRole('button', { name: 'Add a picture of Aria' }));
    await waitFor(() =>
      expect(container.querySelector('.character-id-row .card-picture.head img')).toHaveAttribute(
        'src',
        'trifold-media://library/characters/portraits/01J0000000000000000000PICT.png',
      ),
    );
    // Back on the card, the same picture.
    await user.click(screen.getByRole('button', { name: 'Back to characters' }));
    expect(screen.getByRole('button', { name: 'Change the picture of Aria' })).toBeInTheDocument();
    // A Trifold character: in the sheet's header, editing (a blank sheet) and reading.
    await user.click(screen.getByRole('button', { name: 'Open Bren' }));
    const editor = within(screen.getByTestId('sheet-editor'));
    expect(editor.getByRole('button', { name: 'Add a picture of Bren' })).toBeInTheDocument();
    await user.click(editor.getByRole('button', { name: 'Done' }));
    const view = within(await screen.findByTestId('sheet-view'));
    await user.click(view.getByRole('button', { name: 'Add a picture of Bren' }));
    await waitFor(() =>
      expect(lastSaved()).toMatchObject({ id: 'C2', portrait: expect.any(String) }),
    );
    expect(view.getByRole('button', { name: 'Change the picture of Bren' })).toBeInTheDocument();
  });

  it('duplicates a character from its card, and deletes one after DELETE', async () => {
    const user = userEvent.setup();
    vi.mocked(window.trifold.characters.duplicate).mockResolvedValueOnce(
      external({ id: 'C2', name: 'Aria (copy)' }),
    );
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Duplicate Aria' }));
    expect(window.trifold.characters.duplicate).toHaveBeenCalledWith('C1');
    expect(await screen.findByRole('button', { name: 'Open Aria (copy)' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete Aria (copy)…' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Type DELETE to delete Aria (copy)' }),
      'DELETE',
    );
    await user.click(screen.getByRole('button', { name: 'Delete character' }));
    await waitFor(() => expect(window.trifold.characters.remove).toHaveBeenCalledWith('C2'));
    expect(screen.queryByRole('button', { name: 'Open Aria (copy)' })).toBeNull();
  });

  it('makes a Trifold character and opens it on its sheet', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<CharactersPage />);
    expect(await screen.findByText(/No characters yet/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New character' }));
    const panel = within(screen.getByTestId('new-character'));
    // One question at a time: nothing is picked, and nothing past the first step shows.
    expect(panel.getByRole('radio', { name: 'Trifold character' })).not.toBeChecked();
    expect(panel.queryByRole('textbox', { name: 'Character name' })).toBeNull();
    expect(panel.getByRole('button', { name: 'Create' })).toBeDisabled();
    await user.click(panel.getByRole('radio', { name: 'Trifold character' }));
    await user.click(panel.getByRole('radio', { name: 'Blank sheet' }));
    await user.type(panel.getByRole('textbox', { name: 'Character name' }), 'Bren');
    await user.click(panel.getByRole('button', { name: 'Create' }));
    // A blank sheet opens ready to fill in (ADR 0084).
    expect(await screen.findByTestId('sheet-editor')).toBeInTheDocument();
    expect(lastSaved()).toMatchObject({ name: 'Bren', kind: 'trifold' });
    expect(lastSaved().sheet).toEqual(blankSheet());
  });

  it('opens the guided builder for a Trifold character, and cancels back', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([]);
    vi.mocked(window.trifold.compendium.search).mockResolvedValue({
      rows: [],
      total: 0,
      tookMs: 0,
    } as never);
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'New character' }));
    const panel = within(screen.getByTestId('new-character'));
    await user.click(panel.getByRole('radio', { name: 'Trifold character' }));
    await user.click(panel.getByRole('radio', { name: 'Guided builder' }));
    await user.type(panel.getByRole('textbox', { name: 'Character name' }), 'Wren');
    expect(panel.getByRole('radio', { name: '2024 rules' })).toBeChecked();
    await user.click(panel.getByRole('button', { name: 'Start building' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('may be switched off');
    expect(window.trifold.characters.save).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByText(/No characters yet/)).toBeInTheDocument();
  });

  it('edits an External character’s numbers and link, saved a moment later', async () => {
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Open Aria' }));
    const ac = screen.getByRole('spinbutton', { name: 'AC' });
    await user.clear(ac);
    await user.type(ac, '16');
    await user.type(screen.getByRole('textbox', { name: 'Character sheet link' }), 'ftp://x');
    expect(screen.getByRole('alert')).toHaveTextContent('starts with http:// or https://');
    expect(screen.getByRole('alert')).toHaveClass('banner', 'error');
    await user.clear(screen.getByRole('textbox', { name: 'Character sheet link' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Character sheet link' }),
      'https://example.test/sheet',
    );
    await waitFor(() =>
      expect(lastSaved()).toMatchObject({
        numbers: { ac: 16 },
        sheetUrl: 'https://example.test/sheet',
      }),
    );
  });

  it('asks before making an External character a Trifold one; Escape or the cancel keeps it', async () => {
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Open Aria' }));
    const ask = () => screen.getByRole('button', { name: 'Make it a Trifold character…' });
    await user.click(ask());
    const confirm = within(screen.getByRole('group', { name: 'Make it a Trifold character?' }));
    expect(
      confirm.getByText(/This cannot be undone: a Trifold character stays one\./),
    ).toBeVisible();
    // The shared inline confirm: compact buttons, the action not a danger one, focus on the cancel.
    const make = confirm.getByRole('button', { name: 'Make it a Trifold character' });
    expect(make).toHaveClass('btn', 'small', 'primary');
    expect(make).not.toHaveClass('danger');
    const keep = confirm.getByRole('button', { name: 'Keep it External' });
    expect(keep).toHaveClass('btn', 'small');
    expect(keep).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Make it a Trifold character?' })).toBeNull();
    await user.click(ask());
    await user.click(screen.getByRole('button', { name: 'Keep it External' }));
    expect(ask()).toBeInTheDocument();
    expect(screen.getByTestId('external-form')).toBeInTheDocument();
  });

  it('makes an External character a Trifold one, keeping its numbers', async () => {
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Open Aria' }));
    await user.click(screen.getByRole('button', { name: 'Make it a Trifold character…' }));
    await user.click(screen.getByRole('button', { name: 'Make it a Trifold character' }));
    expect(await screen.findByTestId('sheet-editor')).toBeInTheDocument();
    // The entered AC is kept, set by hand, until the sheet is filled in.
    await user.click(screen.getByRole('button', { name: 'AC 14, set by hand' }));
    expect(screen.getByRole('spinbutton', { name: 'AC, set by hand' })).toHaveValue(14);
    expect(screen.getByRole('button', { name: /Who they are/ })).toHaveTextContent('Bard');
    await waitFor(() => expect(lastSaved()).toMatchObject({ kind: 'trifold' }));
  });

  it('works out a Trifold sheet’s numbers, and an override resets', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([
      external({ kind: 'trifold', sheet: blankSheet() }),
    ]);
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Open Aria' }));
    // An empty sheet opens in its editing state (ADR 0084).
    const dex = screen.getByRole('spinbutton', { name: 'Dexterity' });
    await user.clear(dex);
    await user.type(dex, '16');
    expect(screen.getByRole('button', { name: 'AC 13, Dex' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Initiative +3, Dex' })).toBeInTheDocument();
    const stealth = () => screen.getByRole('button', { name: /^Stealth proficiency/ });
    await user.click(stealth());
    await user.click(stealth());
    expect(stealth()).toHaveAccessibleName('Stealth proficiency: Expertise');
    expect(screen.getByText('+7')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'AC 13, Dex' }));
    await user.type(screen.getByRole('spinbutton', { name: 'AC, set by hand' }), '15');
    expect(screen.getByRole('button', { name: 'AC 15, set by hand' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset to 13' }));
    expect(screen.getByRole('button', { name: 'AC 13, Dex' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add an attack' }));
    await user.keyboard('Rapier{Enter}');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Rapier ability' }), 'dex');
    expect(screen.getByText('+5')).toBeInTheDocument();
    await waitFor(() =>
      expect(lastSaved().sheet).toMatchObject({
        abilities: { dex: 16 },
        skills: { stealth: 'expertise' },
        overrides: {},
        attacks: [{ name: 'Rapier', ability: 'dex' }],
      }),
    );
    // A long walk through the editor: past the 5 s default on a loaded machine.
  }, 15_000);

  it('deletes a character only after DELETE is typed', async () => {
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Open Aria' }));
    await user.click(screen.getByRole('button', { name: 'Delete Aria' }));
    const button = screen.getByRole('button', { name: 'Delete character' });
    expect(button).toBeDisabled();
    await user.type(screen.getByRole('textbox', { name: 'Type DELETE to delete Aria' }), 'DELETE');
    await user.click(button);
    expect(window.trifold.characters.remove).toHaveBeenCalledWith('C1');
    expect(await screen.findByText(/No characters yet/)).toBeInTheDocument();
  });
  it('says a save failed on the open character, not only on the list', async () => {
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'Open Aria' }));
    await screen.findByTestId('character-editor');
    vi.mocked(window.trifold.characters.save).mockRejectedValueOnce(new Error('disk full'));
    useCharacterStore.getState().change('C1', { notes: 'New' });
    await useCharacterStore.getState().flush('C1');
    const alert = await screen.findByTestId('character-save-error');
    expect(alert).toHaveTextContent('Aria was not saved: disk full');
    expect(within(screen.getByTestId('character-editor')).getByRole('alert')).toBe(alert);
    await user.click(within(alert).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('character-save-error')).toBeNull();
  });
});

describe('For which campaign? (ADR 0086)', () => {
  it('offers the campaigns played in and run, takes the campaign’s rules, and builds for it', async () => {
    vi.mocked(window.trifold.characters.list).mockResolvedValue([]);
    const running = [
      {
        id: 'gm1',
        name: 'Sunken Keep',
        slug: 'sunken-keep',
        updatedAt: now,
        pcCount: 0,
        encounterCount: 0,
        preferredEdition: '2014' as const,
      },
    ];
    const playing = [
      {
        campaignId: 'j1',
        campaignName: 'Greyford',
        displayName: 'Sam',
        sheets: [],
        joinedAt: now,
        lastLiveAt: null,
        openedAt: null,
        claimed: false,
      },
    ];
    // Read twice: by the page, for its campaign pills, and by New character.
    vi.mocked(window.trifold.campaigns.list)
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce(running);
    vi.mocked(window.trifold.joined.list)
      .mockResolvedValueOnce(playing)
      .mockResolvedValueOnce(playing);
    const user = userEvent.setup();
    render(<CharactersPage />);
    await user.click(await screen.findByRole('button', { name: 'New character' }));
    const panel = within(screen.getByTestId('new-character'));
    await user.click(panel.getByRole('radio', { name: 'Trifold character' }));
    await user.click(panel.getByRole('radio', { name: 'Guided builder' }));
    const which = within(panel.getByRole('group', { name: 'For which campaign?' }));
    await waitFor(() => expect(which.getAllByRole('radio')).toHaveLength(3));
    // Headings above the rows: the campaigns played in, then those run, then none.
    expect(panel.getByText('Campaigns you play in')).toBeInTheDocument();
    expect(panel.getByText('Your campaigns')).toBeInTheDocument();
    expect(which.getByRole('radio', { name: 'Greyford' })).toHaveAccessibleDescription(
      '2024 rules',
    );
    // None is open: no campaign, until one is picked.
    expect(which.getByRole('radio', { name: 'No campaign' })).toBeChecked();
    await user.click(which.getByRole('radio', { name: 'Sunken Keep' }));
    expect(panel.getByRole('radio', { name: 'Legacy rules (2014)' })).toBeChecked();
    await user.click(panel.getByRole('radio', { name: 'Blank sheet' }));
    await user.type(panel.getByRole('textbox', { name: 'Character name' }), 'Wren');
    await user.click(panel.getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(lastSaved()).toMatchObject({
        name: 'Wren',
        campaign: { campaignId: 'gm1', name: 'Sunken Keep' },
      }),
    );
  });
});
