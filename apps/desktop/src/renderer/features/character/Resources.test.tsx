import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankSheet, setSlotsUsed } from '@trifold/rules';
import type { Sheet } from '@trifold/schema';
import { useRollLogStore } from '../../stores/rollLogStore';
import { useTableRollStore } from '../../stores/tableRollStore';
import { Pips, ResourcesSection, type SheetEvent } from './Resources';

/** Resources on a Trifold sheet (ADR 0074), drawn as pips (ADR 0080). */

const start: Sheet = {
  ...blankSheet(),
  classes: [{ name: 'Cleric', subclass: '', level: 3 }],
  abilities: { str: 10, dex: 10, con: 14, int: 10, wis: 16, cha: 10 },
  slots: [4, 2],
  features: [
    {
      id: 'f1',
      name: 'Channel Divinity',
      from: 'Cleric',
      text: '',
      uses: { max: 2, used: 0, reset: 'short' },
    },
  ],
};

/**
 * The section with the sheet kept in state, as the character store keeps it, and what the sheet
 * puts around it: a level's slots as pips, and Undo for the last thing said that has one.
 */
function Harness({
  onHeal,
  seen,
  said,
}: {
  onHeal?(n: number): void;
  seen(s: Sheet): void;
  said?(event: SheetEvent): void;
}) {
  const [sheet, setSheet] = useState(start);
  const latest = useRef(start);
  const [last, setLast] = useState<SheetEvent | null>(null);
  const change = (next: Sheet) => {
    latest.current = next;
    setSheet(next);
    seen(next);
  };
  return (
    <>
      <Pips
        label="Level 1 slot"
        max={sheet.slots[0]!}
        used={sheet.slotsUsed?.[0] ?? 0}
        onChange={(used) => change(setSlotsUsed(sheet, 1, used))}
      />
      <ResourcesSection
        sheet={sheet}
        latest={() => latest.current}
        edition="2024"
        actor="Maren"
        onChange={change}
        onSaid={(event) => {
          setLast(event);
          said?.(event);
        }}
        {...(onHeal ? { onHeal } : {})}
      />
      {last?.undo && (
        <button
          type="button"
          onClick={() => {
            change(last.undo!);
            setLast(null);
          }}
        >
          Undo
        </button>
      )}
    </>
  );
}

/** What was last said, as the sheet's readout words it. */
const line = (said: ReturnType<typeof vi.fn>) => {
  const event = said.mock.lastCall![0] as SheetEvent;
  return `${event.label}: ${event.detail}.`;
};

beforeEach(() => {
  useRollLogStore.setState({ entries: [] });
  useTableRollStore.setState({ mode: 'table', send: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Resources', () => {
  it('is a sheet section like the others: an h3 heading on the sheet’s rule', () => {
    render(<Harness seen={vi.fn()} />);
    const section = screen.getByTestId('resources');
    expect(section).toHaveClass('sh-sec');
    expect(within(section).getByRole('heading', { name: 'Resources' }).tagName).toBe('H3');
  });

  it('spends slots and uses with their pips, and gives one back', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    render(<Harness seen={seen} />);
    // A filled pip is one left: pressing it spends one; pressing a hollow one gives one back.
    await user.click(screen.getByRole('button', { name: 'Level 1 slot 1, available' }));
    await user.click(screen.getByRole('button', { name: 'Level 1 slot 2, available' }));
    expect(screen.getByRole('group', { name: 'Level 1 slot: 2 of 4 left' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Level 1 slot 4, used' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await user.click(screen.getByRole('button', { name: 'Level 1 slot 4, used' }));
    expect(seen.mock.lastCall![0].slotsUsed).toEqual([1]);
    await user.click(screen.getByRole('button', { name: 'Channel Divinity use 1, available' }));
    expect(seen.mock.lastCall![0].features[0].uses.used).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Heroic Inspiration 1, used' }));
    expect(seen.mock.lastCall![0].inspiration).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Hit die d8 1, available' }));
    expect(seen.mock.lastCall![0].hitDiceUsed).toEqual({ 8: 1 });
  });

  it('rests, says what came back, and undoes it; a long rest asks first', async () => {
    const seen = vi.fn();
    const said = vi.fn();
    const user = userEvent.setup();
    render(<Harness seen={seen} said={said} />);
    await user.click(screen.getByRole('button', { name: 'Channel Divinity use 1, available' }));
    await user.click(screen.getByRole('button', { name: 'Level 1 slot 1, available' }));
    await user.click(screen.getByRole('button', { name: 'Short rest' }));
    expect(line(said)).toBe('Short rest: Channel Divinity back.');
    // Slots are not Pact Magic here: they wait for a long rest.
    expect(seen.mock.lastCall![0].slotsUsed).toEqual([1]);
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(seen.mock.lastCall![0].features[0].uses.used).toBe(1);

    // Long rest asks, and Keep (or Escape) leaves everything as it was.
    const calls = seen.mock.calls.length;
    await user.click(screen.getByRole('button', { name: 'Long rest' }));
    const ask = screen.getByRole('group', { name: 'Take a long rest?' });
    expect(within(ask).getByRole('button', { name: 'Keep' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Take a long rest?' })).toBeNull();
    expect(seen.mock.calls.length).toBe(calls);
    await user.click(screen.getByRole('button', { name: 'Long rest' }));
    await user.click(
      within(screen.getByRole('group', { name: 'Take a long rest?' })).getByRole('button', {
        name: 'Long rest',
      }),
    );
    expect(line(said)).toBe('Long rest: Channel Divinity, spell slots back.');
    expect(seen.mock.lastCall![0].slotsUsed).toEqual([]);
  });

  it('spends a hit die: sends the healing at the table, or says the total away from it', async () => {
    const onHeal = vi.fn();
    const seen = vi.fn();
    const said = vi.fn();
    const user = userEvent.setup();
    const { unmount } = render(<Harness seen={seen} said={said} onHeal={onHeal} />);
    expect(screen.getByText('3 of 3 d8 left')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Spend a d8' }));
    expect(screen.getByText('2 of 3 d8 left')).toBeInTheDocument();
    const healed = onHeal.mock.lastCall![0] as number;
    // A d8 plus Con +2.
    expect(healed).toBeGreaterThanOrEqual(3);
    expect(healed).toBeLessThanOrEqual(10);
    expect(line(said)).toContain('sent to the table');
    unmount();
    render(<Harness seen={seen} said={said} />);
    await user.click(screen.getByRole('button', { name: 'Spend a d8' }));
    expect(line(said)).toContain('add it to your hit points');
  });

  it('rolls a spent hit die with the app’s dice and logs it here for the character, never at the table', async () => {
    // Table rolls on, with a table to ask: the hit die is still rolled and logged here.
    const send = vi.fn();
    useTableRollStore.setState({ mode: 'table', send });
    // Half way up a d8 is a 5; Con 14 adds 2.
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const onHeal = vi.fn();
    const said = vi.fn();
    const user = userEvent.setup();
    render(<Harness seen={() => undefined} said={said} onHeal={onHeal} />);
    await user.click(screen.getByRole('button', { name: 'Spend a d8' }));
    expect(send).not.toHaveBeenCalled();
    expect(onHeal).toHaveBeenCalledWith(7);
    expect(line(said)).toBe('Hit die: rolled 5 on a d8, 7 HP, sent to the table.');
    const entries = useRollLogStore.getState().entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: 'dice',
      label: 'Hit die: 1d8+2',
      expression: '1d8+2',
      total: 7,
      faces: '1d8: 5',
      source: 'pool',
      actor: 'Maren',
    });
    // Marking a die used by its pip is not a roll.
    await user.click(screen.getByRole('button', { name: 'Hit die d8 1, available' }));
    expect(useRollLogStore.getState().entries).toHaveLength(1);
  });

  it('keeps both of two quick changes made before the sheet is drawn again', async () => {
    const seen = vi.fn();
    const user = userEvent.setup();
    // The store has the change at once, but the section is not drawn again between the clicks.
    let now = start;
    render(
      <ResourcesSection
        sheet={start}
        latest={() => now}
        edition="2024"
        actor="Maren"
        onChange={(next) => {
          now = next;
          seen(next);
        }}
        onSaid={() => undefined}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Hit die d8 1, available' }));
    await user.click(screen.getByRole('button', { name: 'Heroic Inspiration 1, used' }));
    await user.click(screen.getByRole('button', { name: 'Channel Divinity use 1, available' }));
    const last = seen.mock.lastCall![0] as Sheet;
    expect(last.hitDiceUsed).toEqual({ 8: 1 });
    expect(last.inspiration).toBe(true);
    expect(last.features[0]!.uses!.used).toBe(1);
  });

  it('draws inert pips for a sheet that only reads', () => {
    render(<Pips label="Level 1 slot" max={3} used={1} />);
    expect(screen.getByRole('group', { name: 'Level 1 slot: 2 of 3 left' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
