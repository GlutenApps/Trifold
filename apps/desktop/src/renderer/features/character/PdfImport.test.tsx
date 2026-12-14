import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PdfSheetPreview } from '@trifold/api';
import { blankSheet } from '@trifold/rules';
import { CHARACTER_SCHEMA_VERSION, type Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { CharactersPage } from './CharactersPage';
import { SheetEditor } from './SheetEditor';

/** Import from PDF (ADR 0073): read, preview, then create or replace; nothing written before. */

const sheet = {
  ...blankSheet(),
  classes: [{ name: 'Wizard', subclass: '', level: 3 }],
  species: 'Dwarf',
  background: 'Sage',
  abilities: { str: 10, dex: 14, con: 14, int: 17, wis: 12, cha: 8 },
  maxHp: 20,
  overrides: { ac: 15 },
};
const preview: PdfSheetPreview = {
  fileName: 'orrin.pdf',
  name: 'Orrin Vale',
  edition: '2014',
  sheet,
  notes: 'Backstory: Raised in a mountain library.',
  warnings: ['No hit point maximum on the sheet; set it on the sheet.'],
};

const lastSaved = () =>
  vi.mocked(window.trifold.characters.save).mock.calls.at(-1)?.[0] as Character;

beforeEach(() => {
  useCharacterStore.setState({
    characters: [],
    loaded: false,
    openId: null,
    error: null,
    building: null,
  });
  vi.mocked(window.trifold.characters.save).mockClear();
  vi.mocked(window.trifold.characters.list).mockResolvedValue([]);
  vi.mocked(window.trifold.characters.readPdf).mockReset();
});

/** New character up to its PDF step: a Trifold character, started from a PDF. */
async function startImport() {
  const user = userEvent.setup();
  render(<CharactersPage />);
  await user.click(await screen.findByRole('button', { name: 'New character' }));
  const panel = within(screen.getByTestId('new-character'));
  await user.click(panel.getByRole('radio', { name: 'Trifold character' }));
  await user.click(panel.getByRole('radio', { name: 'Import from PDF' }));
  return { user, panel };
}

describe('Import from PDF', () => {
  it('reads the PDF in New character, previews the sheet, then creates it with its rules and notes', async () => {
    vi.mocked(window.trifold.characters.readPdf).mockResolvedValue(preview);
    const { user, panel } = await startImport();
    expect(panel.getByRole('button', { name: 'Check the sheet' })).toBeDisabled();
    await user.click(panel.getByRole('button', { name: 'Choose PDF…' }));
    // Who was read, before anything else opens.
    expect(panel.getByTestId('character-pdf-picked')).toHaveTextContent(
      'Orrin Vale · Wizard 3 · Dwarf · from orrin.pdf',
    );
    expect(panel.getByRole('button', { name: 'Choose another PDF…' })).toBeInTheDocument();
    await user.click(panel.getByRole('button', { name: 'Check the sheet' }));

    // The sheet read opens to check over, without choosing the PDF again.
    const check = within(await screen.findByTestId('pdf-import'));
    expect(check.getByText('orrin.pdf')).toBeInTheDocument();
    expect(check.getByRole('textbox', { name: 'Name' })).toHaveValue('Orrin Vale');
    expect(check.getByRole('combobox', { name: 'Rules' })).toHaveValue('2014');
    expect(check.getByTestId('pdf-warnings')).toHaveTextContent('No hit point maximum');
    expect(check.getByTestId('sheet-view')).toHaveTextContent('Wizard 3 · Dwarf · Sage');
    expect(check.getByText(/1 number kept as the PDF gives it/)).toBeInTheDocument();
    // The preview has nothing to edit, and nothing has been written.
    expect(check.queryByRole('button', { name: /^Edit/ })).toBeNull();
    expect(window.trifold.characters.readPdf).toHaveBeenCalledTimes(1);
    expect(window.trifold.characters.save).not.toHaveBeenCalled();

    await user.click(check.getByRole('button', { name: 'Create character' }));
    // A filled-in sheet opens to read, with Edit.
    expect(await screen.findByTestId('sheet-view')).toBeInTheDocument();
    expect(lastSaved()).toMatchObject({
      name: 'Orrin Vale',
      kind: 'trifold',
      edition: '2014',
      notes: 'Backstory: Raised in a mountain library.',
    });
    expect(lastSaved().sheet).toEqual(sheet);
  });

  it('shows why a PDF could not be read, and cancels back with nothing written', async () => {
    vi.mocked(window.trifold.characters.readPdf).mockRejectedValue(
      new Error('This PDF has no fields to read.'),
    );
    const { user, panel } = await startImport();
    await user.click(panel.getByRole('button', { name: 'Choose PDF…' }));
    expect(panel.getByRole('alert')).toHaveTextContent('This PDF has no fields to read.');
    expect(panel.getByRole('alert')).toHaveClass('banner', 'error');
    expect(panel.getByRole('button', { name: 'Check the sheet' })).toBeDisabled();
    await user.click(within(panel.getByRole('alert')).getByRole('button', { name: 'Dismiss' }));
    expect(panel.queryByRole('alert')).toBeNull();
    await user.click(panel.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('new-character')).toBeNull();
    expect(screen.getByText(/No characters yet/)).toBeInTheDocument();
    expect(window.trifold.characters.save).not.toHaveBeenCalled();
  });

  it('does nothing when the file picker is cancelled', async () => {
    vi.mocked(window.trifold.characters.readPdf).mockResolvedValue(null);
    const { user, panel } = await startImport();
    await user.click(panel.getByRole('button', { name: 'Choose PDF…' }));
    expect(panel.getByRole('button', { name: 'Choose PDF…' })).toBeInTheDocument();
    expect(panel.queryByRole('alert')).toBeNull();
    expect(panel.queryByTestId('character-pdf-picked')).toBeNull();
    expect(panel.getByRole('button', { name: 'Check the sheet' })).toBeDisabled();
  });
});

describe('Update from PDF', () => {
  const builtWizard = (level: number): Character => ({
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
      classes: [{ name: 'Wizard', subclass: '', level }],
      maxHp: 6 + 4 * (level - 1),
      kept: ['hp'],
    },
    build: {
      edition: '2024',
      class: { kind: 'class', key: 'wizard', name: 'Wizard' },
      size: 'Medium',
      classSkills: [],
      hitPoints: Array.from({ length: level - 1 }, () => 4),
      improvements: [{ level: 4, detail: '+2 int' }],
    },
    notes: '',
    createdAt: '2026-11-23T00:00:00.000Z',
    updatedAt: '2026-11-23T00:00:00.000Z',
  });

  it('names the levels added in Trifold that the PDF lacks, and keeps the rest of the log', async () => {
    const character = builtWizard(5);
    useCharacterStore.setState({ characters: [character], openId: 'K1' });
    vi.mocked(window.trifold.characters.readPdf).mockResolvedValue({ ...preview, edition: '2024' });
    const user = userEvent.setup();
    render(<SheetEditor character={character} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Update from PDF…' }));
    const panel = within(screen.getByTestId('pdf-import'));
    await user.click(panel.getByRole('button', { name: 'Choose PDF…' }));
    expect(panel.getByTestId('pdf-levels-replaced')).toHaveTextContent(
      'Replaces 2 levels added in Trifold: Wizard 4 and 5.',
    );
    await user.click(panel.getByRole('button', { name: 'Replace sheet' }));
    const next = useCharacterStore.getState().characters[0]!;
    // Wizard 3 agrees with the log's first levels: they stay, the ASI at 4 goes.
    expect(next.build).toMatchObject({ hitPoints: [4, 4], improvements: [] });
    // A finding kept as it is stays kept.
    expect(next.sheet?.kept).toEqual(['hp']);
  });

  it('keeps HP, conditions and what is spent, which the PDF does not have', async () => {
    const built = builtWizard(3);
    const character: Character = {
      ...built,
      sheet: {
        ...built.sheet!,
        status: {
          currentHp: 7,
          conditions: [{ id: 'c1', name: 'Poisoned' }],
        },
        slotsUsed: [1],
        hitDiceUsed: { '6': 2 },
        inspiration: true,
      },
    };
    useCharacterStore.setState({ characters: [character], openId: 'K1' });
    vi.mocked(window.trifold.characters.readPdf).mockResolvedValue({ ...preview, edition: '2024' });
    const user = userEvent.setup();
    render(<SheetEditor character={character} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Update from PDF…' }));
    const panel = within(screen.getByTestId('pdf-import'));
    await user.click(panel.getByRole('button', { name: 'Choose PDF…' }));
    expect(panel.getByText(/HP, conditions, spent slots and hit dice/)).toBeInTheDocument();
    await user.click(panel.getByRole('button', { name: 'Replace sheet' }));
    const next = useCharacterStore.getState().characters[0]!.sheet!;
    expect(next).toMatchObject({
      status: { currentHp: 7, conditions: [{ name: 'Poisoned' }] },
      slotsUsed: [1],
      hitDiceUsed: { '6': 2 },
      inspiration: true,
      species: 'Dwarf',
    });
  });

  it('says nothing about levels when the PDF has every level added here', async () => {
    const character = builtWizard(3);
    useCharacterStore.setState({ characters: [character], openId: 'K1' });
    vi.mocked(window.trifold.characters.readPdf).mockResolvedValue({ ...preview, edition: '2024' });
    const user = userEvent.setup();
    render(<SheetEditor character={character} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Update from PDF…' }));
    const panel = within(screen.getByTestId('pdf-import'));
    await user.click(panel.getByRole('button', { name: 'Choose PDF…' }));
    expect(panel.queryByTestId('pdf-levels-replaced')).toBeNull();
  });

  it('replaces the sheet of a Trifold character after a preview, and drops a log for other rules', async () => {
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
      sheet: blankSheet(),
      build: {
        edition: '2024',
        class: { kind: 'class', key: 'wizard', name: 'Wizard' },
        background: { kind: 'background', key: 'sage', name: 'Sage' },
        species: { kind: 'species', key: 'dwarf', name: 'Dwarf' },
        size: 'Medium',
        abilityMethod: 'standard',
        baseScores: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 },
        increase: { plus2: 'int', plus1: 'con' },
        classSkills: [],
        hitPoints: [],
        improvements: [],
      },
      notes: 'My own notes.',
      createdAt: '2026-11-23T00:00:00.000Z',
      updatedAt: '2026-11-23T00:00:00.000Z',
    };
    useCharacterStore.setState({ characters: [character], openId: 'K1' });
    vi.mocked(window.trifold.characters.readPdf).mockResolvedValue(preview);
    const user = userEvent.setup();
    const { rerender } = render(<SheetEditor character={character} onDone={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Update from PDF…' }));
    const panel = within(screen.getByTestId('pdf-import'));
    await user.click(panel.getByRole('button', { name: 'Choose PDF…' }));
    expect(panel.getByText(/Replacing the sheet loses changes/)).toBeInTheDocument();
    await user.click(panel.getByRole('button', { name: 'Replace sheet' }));
    const next = useCharacterStore.getState().characters[0]!;
    expect(next.sheet).toEqual(sheet);
    expect(next.edition).toBe('2014');
    // The PDF is for the 2014 rules: the 2024 log no longer fits, and Level up builds a new one.
    expect(next.build).toBeUndefined();
    // The player's own notes stay.
    expect(next.notes).toBe('My own notes.');
    rerender(<SheetEditor character={next} onDone={() => {}} />);
    expect(screen.queryByTestId('pdf-import')).toBeNull();
    // Level up stays: any character can level up (ADR 0085 §4).
    expect(screen.getByRole('button', { name: 'Level up' })).toBeInTheDocument();
  });
});
