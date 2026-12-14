import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankSheet } from '@trifold/rules';
import {
  CHARACTER_SCHEMA_VERSION,
  type Character,
  type CompendiumRecord,
  type Sheet,
  type SheetItem,
} from '@trifold/schema';
import { useConcentrationCalls } from '../../stores/concentrationCallStore';
import { useRollLogStore } from '../../stores/rollLogStore';
import { useSourcesStore } from '../../stores/sourcesStore';
import { clearItemFacts } from './itemFacts';
import { clearSpellFacts } from './spellFacts';
import { SheetView } from './SheetView';

/** The character sheet's layout (ADR 0080): tabs, pips, slots by spell level, the readout. */

const now = '2026-11-24T00:00:00.000Z';

const cleric: Character = {
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K9',
  name: 'Maren',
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
    species: 'Dwarf',
    background: 'Acolyte',
    classes: [{ name: 'Cleric', subclass: 'Life Domain', level: 5 }],
    abilities: { str: 14, dex: 10, con: 14, int: 8, wis: 18, cha: 12 },
    saves: ['wis', 'cha'],
    skills: { medicine: 'proficient', religion: 'expertise' },
    spellcastingAbility: 'wis',
    slots: [4, 2],
    slotsUsed: [1],
    maxHp: 43,
    attacks: [
      {
        id: 'a1',
        name: 'Mace',
        ability: 'str',
        proficient: true,
        bonus: 0,
        damage: '1d6 bludgeoning',
      },
    ],
    features: [
      {
        id: 'f1',
        name: 'Channel Divinity',
        from: 'Cleric 2',
        text: 'Turn undead, or call on the domain.',
        uses: { max: 2, used: 1, reset: 'short' },
      },
    ],
    spells: [
      { id: 's1', name: 'Sacred Flame', level: 0, prepared: false },
      { id: 's2', name: 'Bless', level: 1, prepared: true },
      { id: 's3', name: 'Shield of Faith', level: 1, prepared: false },
      { id: 's4', name: 'Aid', level: 2, prepared: true },
    ],
    equipment: [
      { id: 'e1', name: 'Bolts', quantity: 20 },
      { id: 'e2', name: 'Holy Symbol', quantity: 1 },
    ],
    gp: 47,
  },
  notes: 'Owes the ferryman a favour.',
  createdAt: now,
  updatedAt: now,
};

/** The sheet with rolling and resources on, its sheet kept in state as the store keeps it. */
function AtTheTable({ seen, start = cleric }: { seen?(s: Sheet): void; start?: Character }) {
  const [character, setCharacter] = useState(start);
  return (
    <SheetView
      character={character}
      onEdit={() => undefined}
      rolls={{ actor: 'Maren' }}
      resources={{
        onChange: (sheet) => {
          setCharacter((c) => ({ ...c, sheet }));
          seen?.(sheet);
        },
      }}
    />
  );
}

beforeEach(() => {
  useRollLogStore.setState({ entries: [] } as never);
});

describe('the sheet’s tabs', () => {
  it('uses the app’s sub-tabs, with a tab only for what the sheet holds', async () => {
    const user = userEvent.setup();
    render(<SheetView character={cleric} />);
    const tabs = within(screen.getByRole('tablist', { name: 'Sheet sections' }));
    // A narrow sheet (and the test's, which has no width) keeps abilities in a tab.
    expect(tabs.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Actions',
      'Spells',
      'Abilities',
      'Features',
      'Equipment',
      'Character',
    ]);
    expect(tabs.getByRole('tab', { name: 'Actions' })).toHaveAttribute('aria-selected', 'true');
    expect(tabs.getByRole('tab', { name: 'Actions' })).toHaveClass('subtab', 'active');
    await user.click(tabs.getByRole('tab', { name: 'Spells' }));
    expect(tabs.getByRole('tab', { name: 'Spells' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: 'Spells' })).toHaveClass('on');
    expect(screen.getByRole('tabpanel', { name: 'Actions' })).not.toHaveClass('on');
  });

  it('leaves out tabs a blank sheet has nothing for, and says what to add', () => {
    render(
      <SheetView
        character={{ ...cleric, notes: '', sheet: blankSheet() }}
        onEdit={() => undefined}
      />,
    );
    const tabs = within(screen.getByRole('tablist', { name: 'Sheet sections' }));
    expect(tabs.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Actions', 'Abilities']);
    expect(screen.getByText('No attacks, spells, features or equipment yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add in Edit' })).toBeInTheDocument();
  });
});

describe('what can be pressed (ADR 0080)', () => {
  it('draws a read-only sheet with nothing pressable: plain numbers, inert pips, no turn bar', () => {
    render(<SheetView character={cleric} />);
    expect(screen.queryByRole('button', { name: /^Roll / })).toBeNull();
    expect(screen.queryByRole('button', { name: /available|used/ })).toBeNull();
    expect(screen.getByRole('group', { name: 'Level 1 slot: 3 of 4 left' })).toBeInTheDocument();
    expect(screen.queryByTestId('sheet-last-roll')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Cast / })).toBeNull();
  });

  it('makes rollable numbers buttons, and only the Initiative tile among the four', () => {
    render(<AtTheTable />);
    const numbers = within(screen.getByLabelText('Numbers'));
    expect(numbers.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Roll Initiative',
    ]);
    expect(screen.getByRole('button', { name: 'Roll Wisdom save' })).toHaveTextContent('+7');
    expect(screen.getByRole('button', { name: 'Roll Mace damage' })).toHaveTextContent('1d6');
    // Proficiency is a diamond with a title, not a pip.
    expect(screen.getByTitle('Expertise')).toHaveClass('sh-prof');
  });

  it('shows a number set by hand in gold, with no other mark', () => {
    const set: Character = {
      ...cleric,
      sheet: { ...cleric.sheet!, overrides: { 'skill.insight': 9, ac: 20 } },
    };
    render(<AtTheTable start={set} />);
    const insight = screen.getByRole('button', { name: 'Roll Insight check' });
    expect(insight).toHaveClass('set');
    expect(insight).toHaveTextContent('+9');
    expect(within(screen.getByLabelText('Numbers')).getByTitle('Set by hand')).toHaveTextContent(
      '20',
    );
    expect(screen.getByRole('button', { name: 'Roll Medicine check' })).not.toHaveClass('set');
  });

  it('gives a cantrip no Prepare: its place stays empty', () => {
    render(<AtTheTable />);
    expect(screen.getByRole('button', { name: 'Cast Sacred Flame' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Prepare Sacred Flame' })).toBeNull();
    const row = screen.getByRole('button', { name: 'Cast Sacred Flame' }).closest('.row-actions')!;
    expect(row.querySelectorAll('.row-slot')).toHaveLength(1);
  });

  it('only lets a row light up when it opens or acts', () => {
    render(<SheetView character={cleric} />);
    const bolts = screen.getByText('Bolts').closest('.sh-row')!;
    expect(bolts).not.toHaveClass('acts');
    const channel = screen.getByRole('button', { name: 'Channel Divinity' }).closest('.sh-row')!;
    expect(channel).toHaveClass('acts');
  });
});

describe('spells', () => {
  /** Every spell the character knows: the list starts on Prepared. */
  const showKnown = () => fireEvent.click(screen.getByRole('button', { name: 'Known' }));

  it('groups spells by level, each with its own slots, prepared first', () => {
    render(<AtTheTable />);
    showKnown();
    const one = within(screen.getByTestId('spell-level-1'));
    expect(one.getByText('3 of 4 slots')).toBeInTheDocument();
    expect(one.getAllByText(/^(Bless|Shield of Faith)$/).map((e) => e.textContent)).toEqual([
      'Bless',
      'Shield of Faith',
    ]);
    // A prepared spell's row is marked; an unprepared one is dimmed, and says so only to a
    // screen reader (its Prepare button shows the rest).
    expect(one.getByText('Bless').closest('.sh-row')).toHaveClass('marked-row');
    expect(one.getByText('not prepared')).toHaveClass('sr-only');
    expect(one.getByText('not prepared').closest('.sh-row')).toHaveClass('muted-row');
    expect(one.getByText('not prepared').closest('.sh-row')).not.toHaveClass('marked-row');
    // Cantrips are always ready, whatever the flag says.
    const cantrips = within(screen.getByTestId('spell-level-0'));
    expect(cantrips.getByText('At will')).toBeInTheDocument();
    expect(cantrips.queryByText('not prepared')).toBeNull();
  });

  it('gives each casting class its spell attack and save DC, and names a spell’s class', () => {
    const twoCasters: Character = {
      ...cleric,
      sheet: {
        ...cleric.sheet!,
        classes: [
          { name: 'Cleric', subclass: '', level: 3, spellcastingAbility: 'wis' },
          { name: 'Wizard', subclass: '', level: 2, spellcastingAbility: 'int' },
        ],
        spells: [
          ...cleric.sheet!.spells,
          { id: 's5', name: 'Magic Missile', level: 1, prepared: true, class: 'Wizard' },
        ],
      },
    };
    render(<AtTheTable start={twoCasters} />);
    // Level 5: proficiency +3; Wis +4, Int -1.
    expect(screen.getAllByTestId('class-casting').map((e) => e.textContent)).toEqual([
      'Cleric+7DC 15',
      'Wizard+2DC 10',
    ]);
    expect(screen.getByRole('button', { name: 'Roll Wizard spell attack' })).toBeInTheDocument();
    const row = screen.getByText('Magic Missile').closest('.sh-row')!;
    expect(within(row as HTMLElement).getByTitle('Cast as a Wizard spell')).toHaveTextContent(
      'Wizard',
    );
  });

  it('shows Pact Magic’s slots as their own pool, spent from their own pips', async () => {
    const pactSheet: Character = {
      ...cleric,
      sheet: {
        ...cleric.sheet!,
        classes: [
          { name: 'Cleric', subclass: '', level: 3 },
          { name: 'Warlock', subclass: '', level: 2 },
        ],
        // Cleric 3's [4, 2] and two 1st-level pact slots.
        slots: [6, 2],
        slotsUsed: [],
        pactSlots: { level: 1, count: 2 },
      },
    };
    let last: Sheet | undefined;
    const user = userEvent.setup();
    render(<AtTheTable start={pactSheet} seen={(s) => (last = s)} />);
    const one = within(screen.getByTestId('spell-level-1'));
    expect(one.getByText('4 of 4 slots')).toBeInTheDocument();
    expect(screen.getByTestId('pact-pool')).toHaveTextContent('Pact Magic: 2 of 2 slots');
    await user.click(one.getByRole('button', { name: 'Level 1 Pact Magic slot 2, available' }));
    expect(last!.slotsUsed).toEqual([1]);
    expect(last!.pactSlots).toEqual({ level: 1, count: 2, used: 1 });
    expect(screen.getByTestId('pact-pool')).toHaveTextContent('Pact Magic: 1 of 2 slots');
    expect(one.getByText('4 of 4 slots')).toBeInTheDocument();
  });

  it('casts with a slot of the spell’s level, says so, and undoes it', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    showKnown();
    expect(
      screen.getByRole('button', { name: 'Cast Shield of Faith with a level 1 slot' }),
    ).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cast Bless with a level 1 slot' }));
    expect(seen.mock.lastCall![0].slotsUsed).toEqual([2]);
    const readout = screen.getByTestId('sheet-last-roll');
    expect(readout).toHaveTextContent('Bless');
    expect(readout).toHaveTextContent('cast with a level 1 slot, 2 left');
    await user.click(within(readout).getByRole('button', { name: 'Undo' }));
    expect(seen.mock.lastCall![0].slotsUsed).toEqual([1]);
    expect(
      within(screen.getByTestId('spell-level-1')).getByText('3 of 4 slots'),
    ).toBeInTheDocument();
  });

  it('offers no Undo once something else has changed the sheet', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    showKnown();
    await user.click(screen.getByRole('button', { name: 'Cast Bless with a level 1 slot' }));
    const readout = screen.getByTestId('sheet-last-roll');
    expect(within(readout).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    // Undo puts the whole sheet back as it was, which would take this Prepare with it.
    await user.click(screen.getByRole('button', { name: 'Prepare Shield of Faith' }));
    expect(readout).toHaveTextContent('Bless');
    expect(within(readout).queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(seen.mock.lastCall![0].spells.find((x: { id: string }) => x.id === 's3').prepared).toBe(
      true,
    );
  });

  it('undoes a long rest straight after it', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    await user.click(screen.getByRole('button', { name: 'Long rest' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Take a long rest?' })).getByRole('button', {
        name: 'Long rest',
      }),
    );
    expect(seen.mock.lastCall![0].slotsUsed).toEqual([]);
    const readout = screen.getByTestId('sheet-last-roll');
    expect(readout).toHaveTextContent('Long rest');
    await user.click(within(readout).getByRole('button', { name: 'Undo' }));
    expect(seen.mock.lastCall![0].slotsUsed).toEqual([1]);
  });

  it('drops a long rest’s Undo once a slot is marked, and keeps the mark', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    await user.click(screen.getByRole('button', { name: 'Long rest' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Take a long rest?' })).getByRole('button', {
        name: 'Long rest',
      }),
    );
    const readout = screen.getByTestId('sheet-last-roll');
    expect(within(readout).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    // Undo would put the sheet from before the rest back, and take this mark with it.
    await user.click(screen.getByRole('button', { name: 'Level 1 slot 1, available' }));
    expect(seen.mock.lastCall![0].slotsUsed).toEqual([1]);
    expect(readout).toHaveTextContent('Long rest');
    expect(within(readout).queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(
      within(screen.getByTestId('spell-level-1')).getByText('3 of 4 slots'),
    ).toBeInTheDocument();
  });

  it('casts a cantrip without spending anything, and says so', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    await user.click(screen.getByRole('button', { name: 'Cast Sacred Flame' }));
    const readout = screen.getByTestId('sheet-last-roll');
    expect(readout).toHaveTextContent('Sacred Flame');
    expect(readout).toHaveTextContent('cast, a cantrip uses no slot');
    // Nothing changed, so nothing was saved and there is nothing to undo.
    expect(seen).not.toHaveBeenCalled();
    expect(within(readout).queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('shows only prepared spells at first, says how many more, and shows them all on request', async () => {
    const user = userEvent.setup();
    render(<AtTheTable />);
    const show = within(screen.getByRole('group', { name: 'Show spells' }));
    // Prepared first: what a player looks for in play.
    expect(show.getByRole('button', { name: 'Prepared' })).toHaveAttribute('aria-pressed', 'true');
    expect(show.getByRole('button', { name: 'Known' })).toHaveAttribute('aria-pressed', 'false');
    const one = within(screen.getByTestId('spell-level-1'));
    expect(one.queryByText('Shield of Faith')).toBeNull();
    expect(one.getByText('1 more not prepared')).toBeInTheDocument();
    // Every row left is prepared, so none needs marking.
    expect(one.getByText('Bless').closest('.sh-row')).not.toHaveClass('marked-row');
    await user.click(show.getByRole('button', { name: 'Known' }));
    expect(show.getByRole('button', { name: 'Known' })).toHaveAttribute('aria-pressed', 'true');
    expect(one.getByText('Shield of Faith')).toBeInTheDocument();
    expect(one.queryByText('1 more not prepared')).toBeNull();
  });
});

describe('the turn bar', () => {
  it('shows the last roll in one line, and the roll mode goes back to normal after it', async () => {
    const user = userEvent.setup();
    render(<AtTheTable />);
    expect(screen.getByTestId('sheet-last-roll')).toHaveTextContent('No rolls yet');
    await user.click(screen.getByRole('button', { name: 'Advantage' }));
    await user.click(screen.getByRole('button', { name: 'Roll Medicine check' }));
    const readout = screen.getByTestId('sheet-last-roll');
    expect(readout).toHaveTextContent('Medicine check');
    expect(readout).toHaveTextContent('1d20+7');
    expect(screen.getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
  });
});

/** The Library's sheet (ADR 0090): private rolls, and HP and conditions on the sheet. */
function InTheLibrary({
  seen,
  start = cleric,
  heldAt = null,
}: {
  seen?(s: Sheet): void;
  start?: Character;
  heldAt?: string | null;
}) {
  const [character, setCharacter] = useState(start);
  return (
    <SheetView
      character={character}
      onEdit={() => undefined}
      rolls={{ actor: 'Maren', private: true }}
      away={{ heldAt }}
      resources={{
        onChange: (sheet) => {
          setCharacter((c) => ({ ...c, sheet }));
          seen?.(sheet);
        },
      }}
    />
  );
}

describe('playing from the Library (ADR 0090)', () => {
  const damage = async (user: ReturnType<typeof userEvent.setup>, amount: string) => {
    const chip = screen.getByRole('button', { name: "Change Maren's HP" });
    if (chip.getAttribute('aria-expanded') !== 'true') await user.click(chip);
    await user.type(screen.getByRole('spinbutton', { name: 'Amount for Maren' }), amount);
    await user.click(screen.getByRole('button', { name: 'Damage' }));
  };

  it('takes damage on the sheet, says it with Undo, and starts death saves at 0', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<InTheLibrary seen={seen} />);
    expect(screen.getByRole('button', { name: "Change Maren's HP" })).toHaveTextContent('HP 43/43');
    await damage(user, '10');
    expect(seen.mock.lastCall![0].status).toEqual({ currentHp: 33, changedAway: true });
    expect(screen.getByTestId('sheet-last-roll')).toHaveTextContent('Damage');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(seen.mock.lastCall![0].status).toBeUndefined();
    await damage(user, '50');
    const saves = screen.getByRole('group', { name: 'Death saves' });
    await user.click(within(saves).getByRole('button', { name: 'Success 3' }));
    expect(within(saves).getByRole('status')).toHaveTextContent('Stable');
    await user.click(within(saves).getByRole('button', { name: 'Success 3' }));
    await user.click(within(saves).getByRole('button', { name: 'Roll death save' }));
    // Whatever it rolled, it is in the readout and changed the saves or brought Maren back.
    expect(screen.getByTestId('sheet-last-roll')).toHaveTextContent('Death save');
    const after = seen.mock.lastCall![0].status;
    expect(
      (after.deathSaves?.successes ?? 0) + (after.deathSaves?.failures ?? 0) > 2 ||
        after.currentHp === 1,
    ).toBe(true);
  });

  it('offers no hit die while a table holds the HP, and says where to spend one', () => {
    render(<InTheLibrary heldAt="Greyford" />);
    const spend = screen.getAllByRole('button', { name: /^Spend a d/ });
    expect(spend.length).toBeGreaterThan(0);
    for (const button of spend) {
      expect(button).toBeDisabled();
      expect(button.getAttribute('title')).toContain('Sheets tab');
    }
  });

  it('gives the concentration save’s DC after damage, until it is rolled', async () => {
    const user = userEvent.setup();
    render(
      <InTheLibrary
        start={{ ...cleric, sheet: { ...cleric.sheet!, concentrating: { name: 'Bless' } } }}
      />,
    );
    await damage(user, '30');
    const held = screen.getByTestId('concentration');
    expect(held).toHaveTextContent('DC 15');
    await user.click(within(held).getByRole('button', { name: 'Roll Concentration save' }));
    expect(held).not.toHaveTextContent('DC 15');
  });

  it('shows the DC the table’s damage left, until the save is rolled (ADR 0083)', async () => {
    const user = userEvent.setup();
    useConcentrationCalls.setState({ calls: {} });
    render(
      <AtTheTable
        start={{ ...cleric, sheet: { ...cleric.sheet!, concentrating: { name: 'Bless' } } }}
      />,
    );
    const held = screen.getByTestId('concentration');
    expect(held).not.toHaveTextContent('DC');
    act(() => useConcentrationCalls.getState().call('K9', { dc: 12, for: 'Bless' }));
    expect(held).toHaveTextContent('DC 12');
    await user.click(within(held).getByRole('button', { name: 'Roll Concentration save' }));
    expect(held).not.toHaveTextContent('DC 12');
    expect(useConcentrationCalls.getState().calls['K9']).toBeUndefined();
  });

  it('shows a DC the table left before the sheet was drawn, for the spell it was left for', () => {
    useConcentrationCalls.setState({ calls: {} });
    useConcentrationCalls.getState().call('K9', { dc: 14, for: 'Bless' });
    render(
      <AtTheTable
        start={{ ...cleric, sheet: { ...cleric.sheet!, concentrating: { name: 'Bless' } } }}
      />,
    );
    expect(screen.getByTestId('concentration')).toHaveTextContent('DC 14');
  });

  it('drops a DC the table left for a spell the sheet no longer concentrates on', () => {
    useConcentrationCalls.setState({ calls: {} });
    useConcentrationCalls.getState().call('K9', { dc: 14, for: 'Bless' });
    render(
      <AtTheTable
        start={{
          ...cleric,
          sheet: { ...cleric.sheet!, concentrating: { name: 'Shield of Faith' } },
        }}
      />,
    );
    expect(screen.getByTestId('concentration')).not.toHaveTextContent('DC');
    expect(useConcentrationCalls.getState().calls['K9']).toBeUndefined();
  });

  it('says once that the table’s damage ended concentration at 0 HP', () => {
    useConcentrationCalls.setState({ calls: {} });
    render(<AtTheTable />);
    act(() => useConcentrationCalls.getState().call('K9', { ended: 'Bless' }));
    expect(screen.getByTestId('sheet-last-roll')).toHaveTextContent('Bless ended at 0 HP');
    expect(useConcentrationCalls.getState().calls['K9']).toBeUndefined();
  });

  it('rolls privately and lists the character’s recent rolls', async () => {
    const user = userEvent.setup();
    render(<InTheLibrary />);
    await user.click(screen.getByRole('button', { name: 'Roll Medicine check' }));
    await user.click(screen.getByRole('button', { name: 'Roll Initiative' }));
    await user.click(screen.getByRole('button', { name: 'Recent rolls' }));
    const list = screen.getByRole('list', { name: 'Recent rolls' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining('Initiative'), expect.stringContaining('Medicine check')]);
  });

  it('shows HP and conditions read only while a connected table holds the character', () => {
    render(
      <InTheLibrary
        heldAt="Greyford"
        start={{ ...cleric, sheet: { ...cleric.sheet!, status: { currentHp: 20 } } }}
      />,
    );
    expect(screen.queryByRole('button', { name: "Change Maren's HP" })).toBeNull();
    expect(screen.getByTestId('sheet-hp')).toHaveTextContent('HP 20/43');
    expect(screen.getByTestId('sheet-status')).toHaveTextContent('At the table in Greyford');
  });
});

describe('equipment (docs/CHARACTER-SHEET.md, items 1 to 5, 20, 21)', () => {
  const record = (name: string, data: Record<string, unknown>) =>
    ({
      kind: 'item',
      key: name.toLowerCase(),
      name,
      sourceId: 'srd-2024',
      edition: '2024',
      displayName: name,
      data: {
        typeCode: 'G',
        magic: false,
        stealthDisadvantage: false,
        properties: [],
        text: '',
        ...data,
      },
    }) as unknown as CompendiumRecord;
  const records: Record<string, CompendiumRecord> = {
    'chain mail': record('Chain Mail', { typeCode: 'HA', ac: 16 }),
    shield: record('Shield', { typeCode: 'S', ac: 2 }),
    'ring of protection': record('Ring of Protection', {
      typeCode: 'RG',
      requiresAttunement: true,
    }),
  };
  const ref = (name: string) => ({ kind: 'item' as const, key: name.toLowerCase(), name });
  const armed: Character = {
    ...cleric,
    sheet: {
      ...cleric.sheet!,
      equipment: [
        { id: 'e1', name: 'Chain Mail', quantity: 1, ref: ref('Chain Mail') },
        { id: 'e2', name: 'Shield', quantity: 1, ref: ref('Shield') },
        { id: 'e3', name: 'Ring of Protection', quantity: 1, ref: ref('Ring of Protection') },
        { id: 'e4', name: 'Rope', quantity: 1, place: 'Backpack' },
        { id: 'e5', name: 'Wand', quantity: 1, uses: { max: 7, used: 2, reset: 'dawn' } },
      ],
      gp: 47,
      coins: { pp: 5, ep: 0, sp: 12, cp: 0 },
      defenses: { resist: ['poison'], immune: [], vulnerable: [], conditionImmune: [] },
      senses: { darkvision: 120 },
    },
  };

  beforeEach(() => {
    clearItemFacts();
    vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (_kind, key) => {
      const r = records[key];
      return r ? [r] : [];
    });
  });

  /** The AC tile's value. */
  const ac = () =>
    within(screen.getByLabelText('Numbers'))
      .getByText('AC')
      .closest('.sh-vital')!
      .querySelector('.sh-v-val')!;

  it('says a rename dropped the item’s link, and Undo puts the name and the link back', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} start={armed} />);
    await user.click(screen.getByRole('button', { name: 'Change Chain Mail' }));
    const said =
      'no longer linked to Chain Mail: it won’t read from the compendium, set AC or need attunement';
    const name = () => screen.getByRole('textbox', { name: /^(Chain Mail|Old mail.*) name$/ });
    const item = () => seen.mock.lastCall![0].equipment[0] as SheetItem;
    expect(screen.queryByText(new RegExp(said))).toBeNull();

    fireEvent.change(name(), { target: { value: 'Old mail' } });
    expect(item()).toEqual({ id: 'e1', name: 'Old mail', quantity: 1 });
    const panel = within(screen.getByRole('group', { name: 'Change Old mail' }).parentElement!);
    expect(panel.getByText(`Renamed, so ${said}.`)).toBeInTheDocument();
    const readout = within(screen.getByTestId('sheet-last-roll'));
    expect(readout.getByText('Chain Mail')).toBeInTheDocument();
    expect(readout.getByText(`renamed, so ${said}`)).toBeInTheDocument();

    // The rest of the name typed keeps Undo, which takes the whole rename back.
    fireEvent.change(name(), { target: { value: 'Old mail shirt' } });
    await user.click(readout.getByRole('button', { name: 'Undo' }));
    expect(item()).toEqual(armed.sheet!.equipment[0]);
    expect(name()).toHaveValue('Chain Mail');
    expect(screen.queryByText(new RegExp(said))).toBeNull();
  });

  it('drops the rename’s Undo once something else on the sheet changes', async () => {
    const user = userEvent.setup();
    render(<AtTheTable start={armed} />);
    await user.click(screen.getByRole('button', { name: 'Change Shield' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Shield name' }), {
      target: { value: 'Buckler' },
    });
    const readout = within(screen.getByTestId('sheet-last-roll'));
    expect(readout.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove Rope' }));
    await user.click(readout.getByRole('button', { name: 'Undo' }));
    // Rope is back; the rename, said before it, is no longer undone.
    expect(screen.getByRole('button', { name: 'Remove Rope' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Buckler name' })).toHaveValue('Buckler');
    expect(screen.getByText(/^Renamed, so no longer linked to Shield/)).toBeInTheDocument();
  });

  it('sets AC from the armour and shield equipped, read from their records', async () => {
    const user = userEvent.setup();
    render(<AtTheTable start={armed} />);
    // No armour setting and nothing equipped: 10 + Dex 0.
    expect(ac()).toHaveTextContent('10');
    await user.click(screen.getByRole('button', { name: 'Equip Chain Mail' }));
    await waitFor(() => expect(ac()).toHaveTextContent('16'));
    await user.click(screen.getByRole('button', { name: 'Equip Shield' }));
    await waitFor(() => expect(ac()).toHaveTextContent('18'));
    expect(screen.getByRole('button', { name: 'Equip Shield' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // Taken off again: the chain mail is known now, so nothing worn means unarmoured.
    await user.click(screen.getByRole('button', { name: 'Equip Chain Mail' }));
    await waitFor(() => expect(ac()).toHaveTextContent('12'));
  });

  it('offers attunement only for items that need it, and counts it against three', async () => {
    const user = userEvent.setup();
    render(<AtTheTable start={armed} />);
    // Attune keeps its place on every row, and is only live for what needs it.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Attune to Ring of Protection' })).toBeEnabled(),
    );
    expect(screen.getByRole('button', { name: 'Attune to Shield' })).toBeDisabled();
    const gear = within(screen.getByRole('tabpanel', { name: 'Equipment' }));
    expect(gear.getByText('0 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Attune to Ring of Protection' }));
    await waitFor(() => expect(gear.getByText('1 of 3')).toBeInTheDocument());
  });

  it('groups items by where they are kept, with coins and charges', () => {
    render(<AtTheTable start={armed} />);
    const places = screen.getAllByTestId('item-place');
    expect(places.map((p) => p.querySelector('h4')?.firstChild?.textContent)).toEqual([
      'On you',
      'Backpack',
    ]);
    expect(within(places[1]!).getByText('Rope')).toBeInTheDocument();
    expect(screen.getByText('5 PP · 47 GP · 12 SP')).toBeInTheDocument();
    expect(
      within(screen.getByRole('tabpanel', { name: 'Equipment' })).getByRole('group', {
        name: 'Wand charge: 5 of 7 left',
      }),
    ).toBeInTheDocument();
  });

  it('offers Give to… only on a row with some left that is not on offer already (ADR 0103)', async () => {
    const onGive = vi.fn();
    const gear: Character = {
      ...armed,
      sheet: {
        ...armed.sheet!,
        equipment: [
          { id: 'e1', name: 'Torch', quantity: 3 },
          { id: 'e2', name: 'Lamp', quantity: 2 },
          { id: 'e3', name: 'Rope', quantity: 0 },
        ],
      },
    };
    // All three torches are on offer, one of the lamps.
    const onOffer: Record<string, number> = { e1: 3, e2: 1 };
    render(
      <SheetView
        character={gear}
        onEdit={() => undefined}
        resources={{ onChange: () => undefined }}
        onGive={onGive}
        giveLeft={(item) => item.quantity - (onOffer[item.id] ?? 0)}
      />,
    );
    await userEvent.click(screen.getByRole('tab', { name: 'Equipment' }));
    expect(screen.queryByRole('button', { name: 'Give Torch to…' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Give Rope to…' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Give Lamp to…' }));
    expect(onGive).toHaveBeenCalledWith(expect.objectContaining({ id: 'e2' }));
  });

  it('shows defences and senses under the tiles', () => {
    render(<SheetView character={armed} />);
    const defs = screen.getByLabelText('Defences and senses');
    expect(defs).toHaveTextContent('Resistantpoison');
    expect(defs).toHaveTextContent('Sensesdarkvision 120 ft');
    // Read only: equipped and attuned are words, not buttons.
    expect(screen.queryByRole('button', { name: /^Equip / })).toBeNull();
  });
});

describe('changing spells and equipment in their tabs (ADR 0082)', () => {
  const row = (name: string, kind: 'spell' | 'item', level: number | null = null) =>
    ({
      id: `r-${name}`,
      kind,
      key: name.toLowerCase(),
      name,
      displayName: name,
      sourceId: 'srd-2024',
      sourceName: 'SRD 5.2.1',
      edition: '2024',
      editions: ['2024'],
      otherVersions: [],
      cr: null,
      type: null,
      size: null,
      environment: null,
      isNpc: false,
      level,
      typeCode: null,
      rarity: null,
    }) as never;

  beforeEach(() => {
    clearItemFacts();
    vi.mocked(window.trifold.compendium.findByKey).mockResolvedValue([]);
    window.trifold.compendium.search = vi.fn(async (q: { kind: string; text?: string }) => ({
      rows:
        q.kind === 'spell' ? [row('Healing Word', 'spell', 1)] : [row('Potion of Healing', 'item')],
      total: 1,
      tookMs: 1,
    })) as never;
  });

  it('adds a spell from the compendium at its level, linked, and undoes it', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    await user.click(screen.getByRole('button', { name: 'Add a spell' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search spells to add' }), 'heal');
    await user.click(await screen.findByRole('button', { name: 'Add Healing Word' }));
    const added = seen.mock.lastCall![0].spells.at(-1);
    expect(added).toMatchObject({
      name: 'Healing Word',
      level: 1,
      prepared: true,
      ref: { kind: 'spell', key: 'healing word' },
    });
    expect(
      within(screen.getByTestId('spell-level-1')).getByText('Healing Word'),
    ).toBeInTheDocument();
    await user.click(
      within(screen.getByTestId('sheet-last-roll')).getByRole('button', { name: 'Undo' }),
    );
    expect(screen.queryByText('Healing Word')).toBeNull();
  });

  it('adds a spell as written at a chosen level', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    await user.click(screen.getByRole('button', { name: 'Add a spell' }));
    await user.type(
      screen.getByRole('searchbox', { name: 'Search spells to add' }),
      'Mote of Dust',
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Level of the spell added as written' }),
      '2',
    );
    await user.click(screen.getByRole('button', { name: /Add “Mote of Dust” as written/ }));
    expect(seen.mock.lastCall![0].spells.at(-1)).toMatchObject({ name: 'Mote of Dust', level: 2 });
  });

  it('prepares, unprepares and removes a spell from its row', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    await user.click(screen.getByRole('button', { name: 'Known' }));
    // No class prepares cantrips, so a cantrip has no Prepare.
    expect(screen.queryByRole('button', { name: 'Prepare Sacred Flame' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Prepare Shield of Faith' }));
    expect(seen.mock.lastCall![0].spells.find((x: { id: string }) => x.id === 's3').prepared).toBe(
      true,
    );
    await user.click(screen.getByRole('button', { name: 'Remove Aid' }));
    expect(seen.mock.lastCall![0].spells.map((x: { name: string }) => x.name)).not.toContain('Aid');
  });

  it('offers Add an item on a sheet with no items and no coins', async () => {
    const user = userEvent.setup();
    const bare = {
      ...cleric,
      sheet: { ...cleric.sheet!, equipment: [], gp: 0, coins: { cp: 0, sp: 0, ep: 0, pp: 0 } },
    };
    render(<AtTheTable start={bare} />);
    await user.click(screen.getByRole('tab', { name: 'Equipment' }));
    expect(screen.getByRole('button', { name: 'Add an item' })).toBeTruthy();
    expect(screen.getByText('No equipment on this sheet yet.')).toBeInTheDocument();
  });

  it('adds an item, then moves it to a place and sets how many in place', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} />);
    await user.click(screen.getByRole('tab', { name: 'Equipment' }));
    await user.click(screen.getByRole('button', { name: 'Add an item' }));
    await user.type(screen.getByRole('searchbox', { name: 'Search items to add' }), 'potion');
    await user.click(await screen.findByRole('button', { name: 'Add Potion of Healing' }));
    await user.click(screen.getByRole('button', { name: 'Change Potion of Healing' }));
    const editor = within(screen.getByRole('group', { name: 'Change Potion of Healing' }));
    await user.type(editor.getByRole('combobox', { name: 'Potion of Healing place' }), 'Backpack');
    const qty = editor.getByRole('spinbutton', { name: 'Potion of Healing quantity' });
    await user.clear(qty);
    await user.type(qty, '3');
    const potion = seen.mock.lastCall![0].equipment.at(-1);
    expect(potion).toMatchObject({ name: 'Potion of Healing', place: 'Backpack', quantity: 3 });
    const groups = () =>
      screen
        .getAllByTestId('item-place')
        .map((p) => p.querySelector('h4')?.firstChild?.textContent);
    // It stays where it was while being changed, so typing a place does not move it mid-word.
    expect(groups()).toEqual(['On you']);
    await user.click(editor.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('group', { name: 'Change Potion of Healing' })).toBeNull();
    expect(groups()).toEqual(['On you', 'Backpack']);
    // Many steps: past the 5 s default when the whole suite runs at once.
  }, 15_000);

  it('removes an item, and offers nothing to change on a read-only sheet', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    const { unmount } = render(<AtTheTable seen={seen} />);
    await user.click(screen.getByRole('button', { name: 'Remove Bolts' }));
    expect(seen.mock.lastCall![0].equipment.map((x: { name: string }) => x.name)).toEqual([
      'Holy Symbol',
    ]);
    unmount();
    render(<SheetView character={cleric} />);
    expect(screen.queryByRole('button', { name: /^Add a/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
  });
});

describe('spells at the table (docs/CHARACTER-SHEET.md, items 13 to 15)', () => {
  const spellRecord = (name: string, level: number, duration: string, ritual = false, text = '') =>
    ({
      kind: 'spell',
      key: name.toLowerCase(),
      name,
      sourceId: 'srd-2024',
      edition: '2024',
      displayName: name,
      data: {
        level,
        school: 'EN',
        ritual,
        time: '1 action',
        range: '30 feet',
        components: 'V, S',
        duration,
        classes: [],
        text,
        rolls: [],
        modifiers: [],
        extra: {},
      },
    }) as unknown as CompendiumRecord;
  const records: Record<string, CompendiumRecord> = {
    bless: spellRecord(
      'Bless',
      1,
      'Concentration, up to 1 minute',
      false,
      'Using a Higher-Level Spell Slot. You can target one additional creature for each spell slot level above 1.',
    ),
    guidance: spellRecord('Guidance', 0, 'Concentration, up to 1 minute'),
    'detect magic': spellRecord('Detect Magic', 1, 'Concentration, up to 10 minutes', true),
  };
  const ref = (name: string) => ({ kind: 'spell' as const, key: name.toLowerCase(), name });
  const linked: Character = {
    ...cleric,
    sheet: {
      ...cleric.sheet!,
      slots: [4, 2],
      slotsUsed: [1],
      spells: [
        { id: 's0', name: 'Guidance', level: 0, prepared: true, ref: ref('Guidance') },
        { id: 's1', name: 'Bless', level: 1, prepared: true, ref: ref('Bless') },
        { id: 's2', name: 'Detect Magic', level: 1, prepared: true, ref: ref('Detect Magic') },
        { id: 's3', name: 'Aid', level: 2, prepared: true },
      ],
    },
  };

  beforeEach(() => {
    clearSpellFacts();
    vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (_kind, key) => {
      const r = records[key];
      return r ? [r] : [];
    });
  });

  it('shows concentration, ritual, casting time and range on linked rows', async () => {
    render(<AtTheTable start={linked} />);
    const one = within(screen.getByTestId('spell-level-1'));
    await waitFor(() => expect(one.getAllByTitle('Needs concentration')).toHaveLength(2));
    expect(one.getAllByTitle('Can be cast as a ritual')).toHaveLength(1);
    expect(one.getAllByText('Action · 30 feet')).toHaveLength(2);
    // An unlinked spell shows only what the sheet has.
    expect(
      within(screen.getByTestId('spell-level-2')).queryByTitle('Needs concentration'),
    ).toBeNull();
  });

  it('upcasts from Cast at in the opened spell, and says so', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} start={linked} />);
    // One row per spell: no upcast menu on the row.
    expect(screen.queryByRole('button', { name: /with a higher slot/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Bless' }));
    const at = within(screen.getByRole('group', { name: 'Cast Bless at' }));
    await waitFor(() => expect(at.getByText('2 left')).toBeInTheDocument());
    expect(at.getByText('3 left')).toBeInTheDocument();
    await user.click(at.getByRole('button', { name: 'Cast Bless at level 2' }));
    await waitFor(() => expect(seen.mock.lastCall![0].slotsUsed).toEqual([1, 1]));
    expect(screen.getByTestId('sheet-last-roll')).toHaveTextContent(
      'cast with a level 2 slot (upcast), 1 left',
    );
    // A spell with no record opens to its Cast at too; Aid is level 2, the highest slot there is.
    await user.click(screen.getByRole('button', { name: 'Aid' }));
    const aid = within(screen.getByRole('group', { name: 'Cast Aid at' }));
    expect(aid.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Cast Aid at level 2',
    ]);
  });

  it('shows one Cast at line for a spell a higher slot does nothing more for', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<AtTheTable start={linked} />);
    await user.click(screen.getByRole('button', { name: 'Detect Magic' }));
    const at = within(screen.getByRole('group', { name: 'Cast Detect Magic at' }));
    await waitFor(() => expect(at.queryByText('Level 2')).toBeNull());
    expect(at.getByText('Level 1')).toBeInTheDocument();
    expect(at.getByText('A higher slot does nothing more for this spell.')).toBeInTheDocument();
    // Its own level spent: the line is the lowest slot left, the one the row's Cast uses.
    unmount();
    render(<AtTheTable start={{ ...linked, sheet: { ...linked.sheet!, slotsUsed: [4] } }} />);
    await user.click(screen.getByRole('button', { name: 'Detect Magic' }));
    const spent = within(await screen.findByRole('group', { name: 'Cast Detect Magic at' }));
    await waitFor(() => expect(spent.getByText('Level 2')).toBeInTheDocument());
    expect(spent.queryByText('Level 1')).toBeNull();
  });

  it('gives each level its own dice in Cast at, with the caster’s modifier for SPELL', async () => {
    const cure = spellRecord('Cure Wounds', 1, 'Instantaneous');
    (cure.data as { rolls: unknown[] }).rolls = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => ({
      dice: `${level * 2}d8+SPELL`,
      description: 'Healing',
      level,
    }));
    vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (_kind, key) =>
      key === 'cure wounds' ? [cure] : [],
    );
    const user = userEvent.setup();
    render(
      <AtTheTable
        start={{
          ...linked,
          sheet: {
            ...linked.sheet!,
            spells: [
              { id: 'c1', name: 'Cure Wounds', level: 1, prepared: true, ref: ref('Cure Wounds') },
            ],
          },
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Cure Wounds' }));
    const at = within(await screen.findByRole('group', { name: 'Cast Cure Wounds at' }));
    // Wisdom 18 is +4; the sheet's slots go to level 2, so Cast at stops there.
    await waitFor(() => expect(at.getByText('2d8+4')).toBeInTheDocument());
    expect(at.getByText('4d8+4')).toBeInTheDocument();
    expect(at.queryByText('6d8+4')).toBeNull();
    // The record's own roll buttons give way to Cast at.
    expect(screen.queryByText(/Healing \(level/)).toBeNull();
  });

  it('casts with the next slot up when the spell’s own level is spent', () => {
    render(<AtTheTable start={{ ...linked, sheet: { ...linked.sheet!, slotsUsed: [4] } }} />);
    expect(screen.getByRole('button', { name: 'Cast Bless with a level 2 slot' })).toBeEnabled();
  });

  it('holds concentration in the turn bar; another concentration spell ends it; End ends it', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<AtTheTable seen={seen} start={linked} />);
    await user.click(screen.getByRole('button', { name: 'Cast Bless with a level 1 slot' }));
    const held = await screen.findByTestId('concentration');
    expect(held).toHaveTextContent('Bless');
    expect(within(held).getByRole('button', { name: 'Roll Concentration save' })).toHaveTextContent(
      '+2',
    );
    await user.click(screen.getByRole('button', { name: 'Cast Guidance' }));
    await waitFor(() => expect(screen.getByTestId('concentration')).toHaveTextContent('Guidance'));
    expect(screen.getByTestId('sheet-last-roll')).toHaveTextContent(
      'concentrating now, Bless ends',
    );
    await user.click(screen.getByRole('button', { name: 'End concentration on Guidance' }));
    expect(screen.queryByTestId('concentration')).toBeNull();
    expect(seen.mock.lastCall![0].concentrating).toBeUndefined();
  });
});

describe('other proficiencies on the sheet', () => {
  it('labels a group as the editor does, and shows a label it does not know as written', () => {
    const { container } = render(
      <SheetView
        character={{
          ...cleric,
          sheet: {
            ...cleric.sheet!,
            otherProficiencies: 'Armour: light, shields. Gaming set: dice. Vehicles (water).',
          },
        }}
      />,
    );
    const lines = [...container.querySelectorAll('.sh-profs > div')].map((line) => [
      line.querySelector('dt')?.textContent ?? null,
      line.querySelector('dd')?.textContent,
    ]);
    expect(lines).toEqual([
      ['Armor', 'light, shields'],
      ['Gaming set', 'dice'],
      [null, 'Vehicles (water)'],
    ]);
  });
});

describe('a weapon’s properties and mastery on its attack (docs/CHARACTER-SHEET.md, item 12)', () => {
  const weapon = (name: string, data: Record<string, unknown>, extra = {}) =>
    ({
      kind: 'item',
      key: name.toLowerCase(),
      name,
      sourceId: 'srd-2024',
      edition: '2024',
      displayName: name,
      data: {
        typeCode: 'M',
        magic: false,
        stealthDisadvantage: false,
        text: '',
        extra,
        ...data,
      },
    }) as unknown as CompendiumRecord;
  const records: Record<string, CompendiumRecord> = {
    longsword: weapon(
      'Longsword',
      { dmg1: '1d8', dmg2: '1d10', properties: ['V', 'M'] },
      { mastery: ['Sap'], masteryText: ['The target has Disadvantage on its next attack roll.'] },
    ),
    dagger: weapon(
      'Dagger',
      { dmg1: '1d4', properties: ['F', 'L', 'T'], range: 'Range 20/60' },
      { mastery: ['Nick'] },
    ),
  };
  const ref = (name: string) => ({ kind: 'item' as const, key: name.toLowerCase(), name });
  const fighter: Character = {
    ...cleric,
    sheet: {
      ...cleric.sheet!,
      attacks: [
        {
          id: 'a1',
          name: 'Longsword',
          ability: 'str',
          proficient: true,
          bonus: 0,
          damage: '1d8 slashing',
          ref: ref('Longsword'),
        },
        {
          id: 'a2',
          name: 'Dagger',
          ability: 'dex',
          proficient: true,
          bonus: 0,
          damage: '1d4 piercing',
          ref: ref('Dagger'),
        },
        {
          id: 'a3',
          name: 'Mace',
          ability: 'str',
          proficient: true,
          bonus: 0,
          damage: '1d6 bludgeoning',
        },
      ],
      features: [
        {
          id: 'wm',
          name: 'Weapon Mastery',
          from: 'Fighter 1',
          text: 'Weapons mastered: Longsword\n\nYour training lets you use the mastery properties.',
        },
      ],
    },
  };

  beforeEach(() => {
    clearItemFacts();
    vi.mocked(window.trifold.compendium.findByKey).mockImplementation(async (_kind, key) => {
      const r = records[key];
      return r ? [r] : [];
    });
  });

  it('shows the properties, and the mastery only of a weapon the character has mastered', async () => {
    render(<SheetView character={fighter} />);
    const row = (name: string) =>
      screen.getByText(name, { selector: '.sh-atk .sh-name' }).closest('.sh-atk') as HTMLElement;
    await waitFor(() =>
      expect(row('Longsword')).toHaveTextContent('slashing · Versatile (1d10) · Mastery: Sap'),
    );
    expect(within(row('Longsword')).getByText('Mastery: Sap')).toHaveAttribute(
      'title',
      'The target has Disadvantage on its next attack roll.',
    );
    expect(row('Dagger')).toHaveTextContent('piercing · Finesse · Light · Thrown (20/60)');
    expect(row('Dagger')).not.toHaveTextContent('Mastery');
    // An attack with no link and no weapon of its name keeps its damage type alone.
    expect(row('Mace').querySelector('.sh-subtext')).toHaveTextContent(/^bludgeoning$/);
  });

  it('reads the weapon of an unlinked attack by its name, as a PDF import leaves it', async () => {
    const imported: Character = {
      ...fighter,
      sheet: {
        ...fighter.sheet!,
        attacks: fighter.sheet!.attacks.map(({ ref: _ref, ...a }) => a),
      },
    };
    render(<SheetView character={imported} />);
    const row = screen
      .getByText('Dagger', { selector: '.sh-atk .sh-name' })
      .closest('.sh-atk') as HTMLElement;
    await waitFor(() => expect(row).toHaveTextContent('Thrown (20/60)'));
  });
});

describe('the preparation count (docs/CHARACTER-SHEET.md, item 16)', () => {
  // A made-up class table: four prepared spells at level 1, one more each level after.
  const clericClass = {
    schemaVersion: 1,
    sourceId: 'srd-2024',
    edition: '2024',
    tags: [],
    id: 'c1',
    kind: 'class',
    key: 'cleric',
    name: 'Cleric',
    displayName: 'Cleric',
    data: {
      hd: 8,
      proficiency: 'Wisdom, Charisma',
      numSkills: 2,
      levels: [],
      extra: {
        casterType: ['FULL'],
        primaryAbility: ['Wisdom'],
        equipment: [],
        'table:Prepared Spells': ['4', '5', '6', '7', '8'],
      },
    },
  } as unknown as CompendiumRecord;

  beforeEach(() => {
    vi.mocked(window.trifold.compendium.search).mockImplementation(async (q) => ({
      rows: q.kind === 'class' ? [{ id: 'c1' } as never] : [],
      total: 0,
      tookMs: 0,
    }));
    vi.mocked(window.trifold.compendium.get).mockImplementation(async (id) =>
      id === 'c1' ? clericClass : null,
    );
    // Read the class definitions again, with this class in them.
    useSourcesStore.setState({ sources: [] });
  });

  it('shows the spells prepared against the class’s limit, and marks too many', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<SheetView character={cleric} />);
    await user.click(screen.getByRole('tab', { name: 'Spells' }));
    // Cleric 5: Bless and Aid prepared, the cantrip and Shield of Faith not counted.
    const count = await screen.findByTestId('prepared-count');
    expect(count).toHaveTextContent('Prepared2 of 8');
    expect(count).not.toHaveClass('over');
    unmount();

    const busy: Character = {
      ...cleric,
      sheet: {
        ...cleric.sheet!,
        classes: [{ name: 'Cleric', subclass: '', level: 1 }],
        spells: [1, 2, 3, 4, 5].map((i) => ({
          id: `p${i}`,
          name: `Prayer ${i}`,
          level: 1,
          prepared: true,
        })),
      },
    };
    render(<SheetView character={busy} />);
    await user.click(screen.getByRole('tab', { name: 'Spells' }));
    const over = await screen.findByTestId('prepared-count');
    expect(over).toHaveTextContent('Prepared5 of 4');
    expect(over).toHaveClass('over');
    useSourcesStore.setState({ sources: [] });
  });
});

describe('the Character tab (docs/CHARACTER-SHEET.md, item 25)', () => {
  const storied: Character = {
    ...cleric,
    sheet: {
      ...cleric.sheet!,
      story: { personality: 'Hums while she works.', backstory: 'Raised in a\nlighthouse.' },
    },
  };

  it('shows who the character is, each part under its name, then the private notes', async () => {
    const user = userEvent.setup();
    render(<SheetView character={storied} />);
    await user.click(screen.getByRole('tab', { name: 'Character' }));
    const story = screen.getByRole('region', { name: 'Character' });
    expect(
      within(story)
        .getAllByRole('term')
        .map((t) => t.textContent),
    ).toEqual(['Personality traits', 'Backstory']);
    expect(within(story).getByText(/Raised in a/)).toHaveTextContent('Raised in a lighthouse.');
    const notes = screen.getByRole('region', { name: 'Notes' });
    expect(notes).toHaveTextContent('Owes the ferryman a favour.');
    expect(notes).toHaveTextContent('Only you see these');
  });

  it('has the tab for a story alone, as the GM sees a shared sheet, with no notes in it', async () => {
    const user = userEvent.setup();
    render(<SheetView character={{ ...storied, notes: '' }} />);
    await user.click(screen.getByRole('tab', { name: 'Character' }));
    expect(screen.getByRole('region', { name: 'Character' })).toHaveTextContent(
      'Hums while she works.',
    );
    expect(screen.queryByRole('region', { name: 'Notes' })).toBeNull();
  });
});
