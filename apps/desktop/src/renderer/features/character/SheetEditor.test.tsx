import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { blankSheet } from '@trifold/rules';
import { CHARACTER_SCHEMA_VERSION, type Character, type Sheet } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { SheetEditor } from './SheetEditor';

/** The sheet in its editing state (ADR 0084): every value changed where it is read, with Undo. */

const now = '2026-11-25T00:00:00.000Z';
const make = (sheet: Partial<Sheet> = {}, name = 'Tamsin'): Character => ({
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K5',
  name,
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
    classes: [{ name: 'Fighter', subclass: '', level: 1 }],
    species: 'Elf',
    background: 'Soldier',
    abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 8 },
    equipment: [{ id: 'i1', name: 'Wand', quantity: 1 }],
    attacks: [
      { id: 'a1', name: 'Longsword', ability: 'str', proficient: true, bonus: 0, damage: '1d8+3' },
    ],
    ...sheet,
  },
  notes: '',
  createdAt: now,
  updatedAt: now,
});

const sheet = () => useCharacterStore.getState().characters[0]!.sheet!;
const onDone = vi.fn();

/** The editor, re-rendered from the store as the pages do. */
function Editor() {
  const current = useCharacterStore((s) => s.characters[0]!);
  return <SheetEditor character={current} onDone={onDone} />;
}

function setup(character = make()) {
  useCharacterStore.setState({ characters: [character], openId: character.id });
  const user = userEvent.setup();
  render(<Editor />);
  return user;
}

beforeEach(() => onDone.mockReset());

describe('the edit bar', () => {
  it('names each change, and Undo takes it back', async () => {
    // The clock alone stands still, so the two presses below fall in one step however slowly a
    // busy machine runs them (the timers user-event needs stay real).
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const user = setup();
    const status = screen.getByTestId('edit-status');
    expect(status).toHaveTextContent('Changes save as you make them.');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'More Strength' }));
    expect(sheet().abilities.str).toBe(17);
    expect(status).toHaveTextContent('Saved: changed Strength');
    // Two presses of the same control are one step.
    await user.click(screen.getByRole('button', { name: 'More Strength' }));
    await user.click(screen.getByRole('button', { name: 'Stealth proficiency: Not proficient' }));
    expect(sheet().skills.stealth).toBe('proficient');
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveAttribute('title', 'Undo: made Stealth proficient');
    await user.click(undo);
    expect(sheet().skills.stealth).toBeUndefined();
    expect(status).toHaveTextContent('Undone: made Stealth proficient');
    await user.click(undo);
    expect(sheet().abilities.str).toBe(16);
    expect(undo).toBeDisabled();
  });

  it('takes back a form on its own, and leaves it alone when undoing something else', async () => {
    window.trifold.compendium.search = vi.fn(async () => ({
      rows: [{ id: 'r1', key: 'wolf', displayName: 'Wolf', kind: 'monster' }],
      total: 1,
    })) as never;
    const user = setup();
    const forms = () => useCharacterStore.getState().characters[0]!.forms ?? [];
    await user.click(screen.getByRole('button', { name: 'More Strength' }));
    await user.click(screen.getByRole('tab', { name: 'Forms' }));
    await user.type(screen.getByRole('searchbox', { name: 'Add a form' }), 'wolf');
    await user.click(await screen.findByRole('button', { name: /Wolf/ }));
    expect(forms().map((f) => f.key)).toEqual(['wolf']);
    // The tab is a section like the editor's others, and a pinned form a chip with a quiet close.
    const section = screen.getByTestId('forms-section');
    expect(section).toHaveClass('sh-sec');
    expect(within(section).getByRole('heading', { level: 3, name: 'Forms' })).toBeInTheDocument();
    const remove = within(section).getByRole('button', { name: 'Remove Wolf' });
    expect(remove).toHaveClass('chrome-btn', 'xs');
    expect(remove).not.toHaveClass('danger');
    expect(remove).toHaveAttribute('title', 'Remove');
    const undo = screen.getByRole('button', { name: 'Undo' });
    expect(undo).toHaveAttribute('title', 'Undo: added the form Wolf');
    await user.click(undo);
    expect(forms()).toEqual([]);
    expect(sheet().abilities.str).toBe(17);
  });

  it('lists what is not set yet, and each goes to its place', async () => {
    const user = setup(make({ species: '', attacks: [], equipment: [] }));
    const missing = within(screen.getByRole('group', { name: 'Not set yet' }));
    expect(missing.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Species',
      'Attacks',
      'Equipment',
    ]);
    await user.click(missing.getByRole('button', { name: 'Attacks' }));
    expect(screen.getByRole('group', { name: 'Add an attack' })).toBeInTheDocument();
    await user.keyboard('Shortsword{Enter}');
    expect(sheet().attacks.map((a) => a.name)).toEqual(['Shortsword']);
  });

  it('stops Add an attack at the most a sheet holds, saying why', () => {
    const attacks = Array.from({ length: 100 }, (_, i) => ({
      id: `a${i}`,
      name: `Blade ${i}`,
      ability: 'str' as const,
      proficient: true,
      bonus: 0,
      damage: '1d6',
    }));
    setup(make({ attacks }));
    const add = screen.getByRole('button', { name: 'Add an attack' });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute('title', 'A sheet holds at most 100 attacks.');
  });

  it('stops a feature’s text and the notes at what a sheet keeps', () => {
    setup(make({ features: [{ id: 'f1', name: 'Second Wind', from: '', text: '' }] }));
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveAttribute('maxLength', '50000');
  });

  it('finishes with Done', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onDone).toHaveBeenCalled();
  });
});

describe('Level up (ADR 0085 §4)', () => {
  it('is on every character, greyed out with the reason when it cannot run', async () => {
    const user = setup(
      make({
        classes: [
          { name: 'Fighter', subclass: '', level: 3 },
          { name: 'Wizard', subclass: '', level: 1 },
        ],
      }),
    );
    await user.click(screen.getByRole('button', { name: /Who they are/ }));
    const button = screen.getByRole('button', { name: 'Level up' });
    expect(button).toBeDisabled();
    await waitFor(() =>
      expect(button).toHaveAttribute(
        'title',
        expect.stringMatching(/Fighter or Wizard class, none of which/),
      ),
    );
  });

  it('names a class no book defines', async () => {
    const user = setup(make({ classes: [{ name: 'Tinkerer', subclass: '', level: 2 }] }));
    await user.click(screen.getByRole('button', { name: /Who they are/ }));
    const button = screen.getByRole('button', { name: 'Level up' });
    await waitFor(() =>
      expect(button).toHaveAttribute(
        'title',
        "Level up needs the Tinkerer class, which isn't in this character's books. Add the level by hand.",
      ),
    );
    expect(button).toBeDisabled();
  });
});

describe('worked-out numbers', () => {
  it('toggles save proficiency and cycles a skill through expertise', async () => {
    const user = setup();
    await user.click(
      screen.getByRole('button', { name: 'Strength save proficiency: Not proficient' }),
    );
    expect(sheet().saves).toEqual(['str']);
    const stealth = () => screen.getByRole('button', { name: /^Stealth proficiency/ });
    await user.click(stealth());
    await user.click(stealth());
    expect(sheet().skills.stealth).toBe('expertise');
    await user.click(stealth());
    expect(sheet().skills.stealth).toBeUndefined();
  });

  it('sets a skill by hand, shows it in gold, and clears it back', async () => {
    const user = setup();
    const toggle = screen.getByRole('button', { name: 'Set skills and passives by hand' });
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const field = screen.getByRole('spinbutton', { name: 'Insight, set by hand' });
    // The worked-out value shows while the field is empty.
    expect(field).toHaveAttribute('placeholder', '+1');
    await user.type(field, '8');
    expect(sheet().overrides['skill.insight']).toBe(8);
    await user.click(toggle);
    // Set by hand: a gold number, with no mark or button beside it.
    const value = screen.getByText('+8');
    expect(value).toHaveClass('set');
    expect(value).toHaveAttribute('title', 'Set by hand. The sheet works out +1.');
    expect(screen.queryByRole('button', { name: /^Reset/ })).toBeNull();
    await user.click(toggle);
    await user.clear(screen.getByRole('spinbutton', { name: 'Insight, set by hand' }));
    expect(sheet().overrides['skill.insight']).toBeUndefined();
  });

  it('opens AC to say where it comes from, and sets it by hand', async () => {
    const user = setup(
      make({
        equipment: [
          {
            id: 'c',
            name: 'Chain mail',
            quantity: 1,
            equipped: true,
            armor: { kind: 'heavy', base: 16 },
          },
        ],
      }),
    );
    await user.click(screen.getByRole('button', { name: 'AC 16, from equipment' }));
    expect(screen.getByTestId('armour-from-items')).toHaveTextContent('Chain mail');
    await user.type(screen.getByRole('spinbutton', { name: 'AC, set by hand' }), '18');
    expect(sheet().overrides.ac).toBe(18);
    expect(screen.getByRole('button', { name: 'AC 18, set by hand' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset to 16' }));
    expect(sheet().overrides.ac).toBeUndefined();
  });

  it('works out max HP from the hit point log, follows Constitution, and sets it by hand', async () => {
    // Fighter 2, Con 14 (+2): 10 and 6 from the dice, 2 more a level.
    const user = setup(
      make({
        classes: [{ name: 'Fighter', subclass: '', level: 2 }],
        maxHp: 20,
        hpLog: { rolls: [10, 6] },
      }),
    );
    expect(screen.queryByRole('spinbutton', { name: 'Max HP' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Max HP 20, worked out' }));
    expect(screen.getByTestId('max-hp-parts')).toHaveTextContent(
      'Hit dice 10, 6, with Constitution +2 a level: 20',
    );
    await user.click(screen.getByRole('button', { name: 'More Constitution' }));
    await user.click(screen.getByRole('button', { name: 'More Constitution' }));
    expect(sheet().maxHp).toBe(22);
    expect(screen.getByRole('button', { name: 'Max HP 22, worked out' })).toBeInTheDocument();
    await user.type(screen.getByRole('spinbutton', { name: 'Max HP, set by hand' }), '30');
    expect(sheet().overrides.maxHp).toBe(30);
    expect(screen.getByRole('button', { name: 'Max HP 30, set by hand' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset to 22' }));
    expect(sheet().overrides.maxHp).toBeUndefined();
    expect(sheet().maxHp).toBe(22);
  });

  it('says which levels the log does not count', async () => {
    const user = setup(
      make({ classes: [{ name: 'Fighter', subclass: '', level: 3 }], hpLog: { rolls: [10] } }),
    );
    await user.click(screen.getByRole('button', { name: /^Max HP 12/ }));
    expect(screen.getByTestId('max-hp-uncounted')).toHaveTextContent(
      '2 levels on the sheet are not in the build log',
    );
  });

  it('keeps max HP as typed on a sheet with no hit point log', async () => {
    const user = setup(make({ maxHp: 14 }));
    const field = screen.getByRole('spinbutton', { name: 'Max HP' });
    await user.clear(field);
    await user.type(field, '17');
    expect(sheet().maxHp).toBe(17);
  });
});

describe('chips', () => {
  it('adds defences, senses and speeds from one bar, each kind where the sheet keeps it', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Add a defence or sense' }));
    const bar = within(screen.getByRole('group', { name: 'Add a defence or sense' }));
    await user.keyboard('fire{Enter}poison{Enter}');
    expect(sheet().defenses?.resist).toEqual(['fire', 'poison']);
    await user.selectOptions(bar.getByRole('combobox', { name: 'Kind' }), 'darkvision');
    await user.type(bar.getByRole('spinbutton', { name: 'Distance' }), '60{Enter}');
    await user.selectOptions(bar.getByRole('combobox', { name: 'Kind' }), 'swim');
    await user.type(bar.getByRole('spinbutton', { name: 'Distance' }), '30{Enter}');
    expect(sheet().senses).toEqual({ darkvision: 60 });
    expect(sheet().speeds).toEqual({ swim: 30 });
    await user.click(screen.getByRole('button', { name: 'Remove Resistant to fire' }));
    expect(sheet().defenses?.resist).toEqual(['poison']);
  });

  it('keeps proficiencies as the one string, grouped', async () => {
    const user = setup(make({ otherProficiencies: 'Armor: light. Languages: Common.' }));
    // The group reads as it does on the sheet.
    expect(screen.getByText('Armor')).toHaveClass('k');
    expect(screen.queryByText('Armour')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add a proficiency' }));
    await user.keyboard('Elvish{Enter}');
    expect(sheet().otherProficiencies).toBe('Armor: light. Languages: Common, Elvish.');
    await user.click(screen.getByRole('button', { name: 'Remove light' }));
    expect(sheet().otherProficiencies).toBe('Languages: Common, Elvish.');
  });
});

describe('tabs', () => {
  it('keeps each coin apart from gold', async () => {
    const user = setup();
    await user.type(screen.getByRole('spinbutton', { name: 'Silver (SP)' }), '12');
    await user.type(screen.getByRole('spinbutton', { name: 'Platinum (PP)' }), '3');
    expect(sheet().coins).toEqual({ cp: 0, sp: 12, ep: 0, pp: 3 });
    expect(sheet().gp).toBe(0);
  });

  it('changes an item in place: where it is kept and its charges', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Change Wand' }));
    await user.type(screen.getByRole('combobox', { name: 'Wand place' }), 'Backpack');
    expect(sheet().equipment[0]!.place).toBe('Backpack');
    await user.type(screen.getByRole('spinbutton', { name: 'Wand charges' }), '7');
    expect(sheet().equipment[0]!.uses).toEqual({ max: 7, used: 0, reset: 'dawn' });
    await user.click(screen.getByRole('button', { name: 'Remove Wand' }));
    expect(sheet().equipment).toEqual([]);
  });

  it('changes an attack, and works out its bonus to hit', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Change Longsword' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Longsword ability' }), 'dex');
    await user.click(screen.getByRole('button', { name: 'More Longsword extra bonus' }));
    expect(sheet().attacks[0]).toMatchObject({ ability: 'dex', bonus: 1 });
    // Dex +2, proficiency +2, bonus +1.
    expect(screen.getByText('+5')).toBeInTheDocument();
  });

  it('sets slots per level from the level heading', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'More Level 1 slots' }));
    await user.click(screen.getByRole('button', { name: 'More Level 1 slots' }));
    expect(sheet().slots).toEqual([2]);
    // Slots at level 1 offer level 2 next.
    expect(screen.getByTestId('edit-level-2')).toBeInTheDocument();
  });

  it('sets each class’s spellcasting ability and a spell’s class on a sheet with several', async () => {
    const user = setup(
      make({
        classes: [
          { name: 'Wizard', subclass: '', level: 3 },
          { name: 'Cleric', subclass: '', level: 1 },
        ],
        spellcastingAbility: 'int',
        spells: [{ id: 's1', name: 'Bless', level: 1, prepared: true }],
      }),
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Cleric spellcasting ability' }),
      'wis',
    );
    expect(sheet().classes.map((c) => c.spellcastingAbility)).toEqual([undefined, 'wis']);
    await user.click(screen.getByRole('button', { name: 'Change Bless' }));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Bless class' }), 'Cleric');
    expect(sheet().spells[0]!.class).toBe('Cleric');
    // Same as above takes the class's own away again.
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Cleric spellcasting ability' }),
      '',
    );
    expect(sheet().classes[1]).not.toHaveProperty('spellcastingAbility');
  });

  it('asks no class’s ability, nor a spell’s class, on a sheet with one class', async () => {
    const user = setup(make({ spells: [{ id: 's1', name: 'Bless', level: 1, prepared: true }] }));
    expect(screen.queryByTestId('class-abilities')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change Bless' }));
    expect(screen.queryByRole('combobox', { name: 'Bless class' })).toBeNull();
  });

  it('lists spells as the sheet does: prepared first and tinted, the rest dimmed', () => {
    setup(
      make({
        slots: [2],
        spells: [
          { id: 'a', name: 'Alarm', level: 1, prepared: false },
          { id: 's', name: 'Shield', level: 1, prepared: true },
        ],
      }),
    );
    const one = within(screen.getByTestId('edit-level-1'));
    const rows = one.getAllByText(/^(Alarm|Shield)$/);
    expect(rows.map((r) => r.textContent)).toEqual(['Shield', 'Alarm']);
    expect(rows[0]!.closest('.sh-row')).toHaveClass('marked-row');
    expect(rows[1]!.closest('.sh-row')).toHaveClass('muted-row');
    expect(rows[1]!.closest('.sh-row')).not.toHaveClass('marked-row');
    // The Prepare button says the rest; no pill.
    expect(one.queryByText('not prepared')).toBeNull();
    expect(one.getByRole('button', { name: 'Prepare Alarm' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('says which slots a short rest gives back, in place of the switch, on a sheet that knows', () => {
    const view = render(
      <SheetEditor
        character={make({ slots: [4, 4], pactSlots: { level: 2, count: 2 } })}
        onDone={onDone}
      />,
    );
    expect(
      screen.getByText('On a short rest, 2 level 2 slots come back (Pact Magic).'),
    ).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: /Slots come back on a short rest/ })).toBeNull();
    view.unmount();
    // Without it, the switch is there.
    render(<SheetEditor character={make({ slots: [4, 4] })} onDone={onDone} />);
    expect(screen.getByRole('checkbox', { name: /Slots come back on a short rest/ })).toBeTruthy();
    expect(screen.queryByText(/On a short rest, /)).toBeNull();
  });

  it('adds a feature with uses that come back on a short rest', async () => {
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Add a feature' }));
    await user.keyboard('Second Wind{Enter}');
    await user.click(screen.getByRole('button', { name: 'More Second Wind uses' }));
    await user.click(screen.getByRole('button', { name: 'Short rest' }));
    expect(sheet().features[0]).toMatchObject({
      name: 'Second Wind',
      uses: { max: 1, used: 0, reset: 'short' },
    });
  });
});

describe('Undo history: merging and its cap', () => {
  let clock = 1_000_000;
  let restore: () => void = () => undefined;
  beforeEach(() => {
    clock = 1_000_000;
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => clock);
    restore = () => spy.mockRestore();
  });
  afterEach(() => restore());

  const press = (name: string, after = 0) => {
    clock += after;
    fireEvent.click(screen.getByRole('button', { name }));
  };
  const undo = () => fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  const undoButton = () => screen.getByRole('button', { name: 'Undo' });

  it('merges the same change within 1.5 s of the last one into one step', () => {
    setup();
    press('More Strength');
    press('More Strength', 1000);
    // Each press restarts the window: 2.4 s after the first, but 1.4 s after the last.
    press('More Strength', 1400);
    expect(sheet().abilities.str).toBe(19);
    undo();
    expect(sheet().abilities.str).toBe(16);
    expect(undoButton()).toBeDisabled();
  });

  it('starts a new step once 1.5 s have passed', () => {
    setup();
    press('More Strength');
    press('More Strength', 1499);
    press('More Strength', 1500);
    expect(sheet().abilities.str).toBe(19);
    undo();
    expect(sheet().abilities.str).toBe(18);
    undo();
    expect(sheet().abilities.str).toBe(16);
    expect(undoButton()).toBeDisabled();
  });

  it('never merges two different changes, however close', () => {
    setup();
    press('More Strength');
    press('More Dexterity', 10);
    press('More Strength', 10);
    undo();
    expect(sheet().abilities).toMatchObject({ str: 17, dex: 15 });
    undo();
    expect(sheet().abilities).toMatchObject({ str: 17, dex: 14 });
    undo();
    expect(sheet().abilities).toMatchObject({ str: 16, dex: 14 });
  });

  it('keeps the last 50 steps and forgets the oldest', () => {
    setup(make({ abilities: { str: 1, dex: 1, con: 14, int: 10, wis: 12, cha: 8 } }));
    // 29 steps of Strength (1 to 30), then 26 of Dexterity (1 to 27): 55 steps, 2 s apart.
    // The buttons are found once: looking each up by role 105 times made this test slow.
    const step = (button: HTMLElement) => {
      clock += 2000;
      fireEvent.click(button);
    };
    const moreStr = screen.getByRole('button', { name: 'More Strength' });
    const moreDex = screen.getByRole('button', { name: 'More Dexterity' });
    for (let i = 0; i < 29; i++) step(moreStr);
    for (let i = 0; i < 26; i++) step(moreDex);
    expect(sheet().abilities).toMatchObject({ str: 30, dex: 27 });
    const undoNow = undoButton();
    for (let i = 0; i < 50; i++) fireEvent.click(undoNow);
    // The first five Strength steps fell off the end, so they stay.
    expect(sheet().abilities).toMatchObject({ str: 6, dex: 1 });
    expect(undoButton()).toBeDisabled();
    expect(undoButton()).toHaveAttribute('title', 'Nothing to undo');
  });
});

describe('the Character tab (docs/CHARACTER-SHEET.md, item 25)', () => {
  it('writes each part of the story on the sheet, and the notes on the character', async () => {
    const user = setup();
    await user.type(screen.getByRole('textbox', { name: 'Bonds' }), 'The lighthouse keeper.');
    expect(sheet().story).toEqual({ bonds: 'The lighthouse keeper.' });
    await user.type(screen.getByRole('textbox', { name: 'Backstory' }), 'Washed ashore.');
    expect(sheet().story).toEqual({ bonds: 'The lighthouse keeper.', backstory: 'Washed ashore.' });
    // A part cleared is gone, not kept empty.
    await user.clear(screen.getByRole('textbox', { name: 'Bonds' }));
    expect(sheet().story).toEqual({ backstory: 'Washed ashore.' });
    await user.type(screen.getByRole('textbox', { name: 'Notes' }), 'Mine alone.');
    expect(useCharacterStore.getState().characters[0]!.notes).toBe('Mine alone.');
    expect(sheet().story).not.toHaveProperty('notes');
  });
});
