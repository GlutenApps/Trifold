import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TableRoll } from '@trifold/api';
import { FLOAT_MS, useRollFloatStore } from '../../stores/rollFloatStore';
import { useRollLogStore } from '../../stores/rollLogStore';
import { useShellStore } from '../../stores/shellStore';
import { logTableRoll } from '../../stores/tableRollStore';
import { RollFloats } from './RollFloats';

let seq = 0;
const roll = (by: string, total: number, label = '1d20'): TableRoll => ({
  id: `t${++seq}`,
  at: Date.now(),
  by,
  label,
  expression: label,
  total,
  faces: `${label}: ${total}`,
});

/** The strip's Dice button the floats rise from. */
function Strip() {
  return (
    <button type="button" data-pop="dice" aria-label="Dice">
      d
    </button>
  );
}

const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe('RollFloats (ADR 0099)', () => {
  let focused: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    useRollLogStore.getState().clear();
    useRollFloatStore.setState({ floats: [], logTab: 'mine', highlight: null, unseen: 0 });
    useShellStore.setState({ pop: null, role: 'gm' });
    focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    // jsdom lays nothing out: give the button a place.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 700,
      bottom: 730,
      left: 900,
      right: 930,
      width: 30,
      height: 30,
      x: 900,
      y: 700,
      toJSON: () => ({}),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows a player’s roll above the Dice button, says it, and lets it go after its time', () => {
    render(
      <>
        <Strip />
        <RollFloats />
      </>,
    );
    act(() => logTableRoll(roll('Wren Ashby', 17, 'Stealth check: 1d20+7')));
    const float = screen.getByTestId('roll-float');
    expect(float).toHaveTextContent('17');
    expect(float).toHaveTextContent('Wren Ashby');
    expect(float).toHaveTextContent('Stealth check: 1d20+7');
    expect(screen.getByTestId('roll-floats')).toHaveAttribute('aria-hidden', 'true');
    expect(float).not.toHaveAttribute('tabindex');
    expect(screen.getByTestId('roll-float-said')).toHaveTextContent(
      'Wren Ashby rolled 17: Stealth check: 1d20+7',
    );
    // The same roll again is said again: the live region gets a new node.
    const first = screen.getByTestId('roll-float-said').firstChild;
    act(() => logTableRoll(roll('Wren Ashby', 17, 'Stealth check: 1d20+7')));
    const second = screen.getByTestId('roll-float-said').firstChild;
    expect(second).toHaveTextContent('Wren Ashby rolled 17: Stealth check: 1d20+7');
    expect(second).not.toBe(first);
    pass(FLOAT_MS - 400);
    expect(screen.getByTestId('roll-float')).toHaveClass('fading');
    pass(600);
    expect(screen.queryByTestId('roll-float')).not.toBeInTheDocument();
  });

  it('waits while the GM is in another window, and while the pointer is on it', () => {
    render(
      <>
        <Strip />
        <RollFloats />
      </>,
    );
    focused.mockReturnValue(false);
    act(() => logTableRoll(roll('Wren Ashby', 5)));
    pass(FLOAT_MS * 2);
    expect(screen.getByTestId('roll-float')).toBeInTheDocument();
    focused.mockReturnValue(true);
    fireEvent.mouseEnter(screen.getByTestId('roll-float'));
    pass(FLOAT_MS * 2);
    expect(screen.getByTestId('roll-float')).not.toHaveClass('fading');
    fireEvent.mouseLeave(screen.getByTestId('roll-float'));
    pass(FLOAT_MS);
    expect(screen.queryByTestId('roll-float')).not.toBeInTheDocument();
  });

  it('runs on in a player console whichever window is in front', () => {
    useShellStore.setState({ role: 'player' });
    focused.mockReturnValue(false);
    render(
      <>
        <Strip />
        <RollFloats />
      </>,
    );
    act(() => logTableRoll(roll('Brannoc Hale', 11)));
    pass(FLOAT_MS + 200);
    expect(screen.queryByTestId('roll-float')).not.toBeInTheDocument();
  });

  it('replaces a roller’s float where it stands with +1, and opens the Table tab when clicked', () => {
    render(
      <>
        <Strip />
        <RollFloats />
      </>,
    );
    act(() => logTableRoll(roll('Brannoc Hale', 12)));
    act(() => logTableRoll(roll('Wren Ashby', 7)));
    act(() => logTableRoll(roll('Brannoc Hale', 3)));
    const shown = screen.getAllByTestId('roll-float');
    expect(shown.map((f) => f.textContent)).toEqual([
      expect.stringMatching(/^3Brannoc Hale.*\+1$/),
      expect.stringMatching(/^7Wren Ashby/),
    ]);
    fireEvent.click(shown[0]!);
    expect(useShellStore.getState().pop).toBe('dice');
    expect(useRollFloatStore.getState().logTab).toBe('table');
    expect(useRollFloatStore.getState().highlight).toBe(useRollLogStore.getState().entries[0]!.id);
    expect(screen.queryByTestId('roll-float')).not.toBeInTheDocument();
  });

  it('clears when the Dice pop-up opens any other way', () => {
    render(
      <>
        <Strip />
        <RollFloats />
      </>,
    );
    act(() => logTableRoll(roll('Wren Ashby', 7)));
    act(() => useShellStore.getState().openPop('dice'));
    expect(screen.queryByTestId('roll-float')).not.toBeInTheDocument();
    expect(useRollFloatStore.getState().logTab).toBe('mine');
  });
});
