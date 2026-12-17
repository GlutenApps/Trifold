import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientMessage, ClientView } from '@trifold/api';
import type { Connection } from './connection';
import { useMovePlan } from './useMovePlan';

/** Moving one's own token: a plan until it is confirmed, the token held while the player decides. */

const viewWith = (tokens: Array<{ id: string; x: number; y: number }>): ClientView =>
  ({
    campaignName: 'Greyford',
    live: true,
    mine: [
      { kind: 'pc', id: 'p1', name: 'Thora', tokenId: 'a' },
      { kind: 'summon', id: 'b', name: 'Wolf', tokenId: 'b' },
      { kind: 'npc', id: 'n1', name: 'Tobin', tokenId: 'held', movementLocked: true },
      { kind: 'npc', id: 'n2', name: 'Pell' },
    ],
    picker: [],
    map: { tokens },
    reclaimMode: 'open',
  }) as unknown as ClientView;

const START = [
  { id: 'a', x: 2, y: 2 },
  { id: 'b', x: 5, y: 5 },
];

function setup(onBegin?: (tokenId: string) => void) {
  const sent: ClientMessage[] = [];
  const clearError = vi.fn();
  const connection = (dragEnded: Connection['dragEnded'] = null): Connection => ({
    link: 'open',
    view: null,
    error: null,
    clearError,
    waiting: null,
    released: null,
    clearReleased: vi.fn(),
    dragEnded,
    sheetAnswer: null,
    addsCharacters: false,
    takesPictures: false,
    messages: false,
    tableVersion: null,
    confirmsEdits: false,
    refused: null,
    talk: null,
    seedTalk: () => undefined,
    markRead: () => undefined,
    send: (m) => void sent.push(m),
    sendMessage: async () => undefined,
  });
  const hook = renderHook(
    (p: { view: ClientView; conn: Connection }) =>
      useMovePlan({ ...p, ...(onBegin ? { onBegin } : {}) }),
    { initialProps: { view: viewWith(START), conn: connection() } },
  );
  const types = () => sent.map((m) => m.type);
  return { ...hook, sent, types, clearError, connection };
}

const plan = (at: { x: number; y: number }, tokenId = 'a') => ({
  tokenId,
  origin: tokenId === 'a' ? { x: 2, y: 2 } : { x: 5, y: 5 },
  at,
  sending: false,
});

describe('useMovePlan', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('lets the player move their own tokens that are not locked', () => {
    const { result } = setup();
    expect([...result.current.drag.movable].sort()).toEqual(['a', 'b']);
    expect(result.current.plan).toBeNull();
    expect(result.current.planSquares).toBe(0);
  });

  it('grabs the token once when a move begins, clears an old refusal and tells the host', () => {
    const onBegin = vi.fn();
    const { result, sent, clearError } = setup(onBegin);
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    expect(sent).toEqual([{ type: 'grab', tokenId: 'a' }]);
    expect(clearError).toHaveBeenCalledTimes(1);
    expect(onBegin).toHaveBeenLastCalledWith('a');
    // A second drag of the token already held does not grab it again.
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    expect(sent).toEqual([{ type: 'grab', tokenId: 'a' }]);
    expect(clearError).toHaveBeenCalledTimes(2);
  });

  it('keeps the hold alive every second while the player decides', () => {
    const { result, sent, types } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => void vi.advanceTimersByTime(3000));
    expect(types()).toEqual(['grab', 'hold', 'hold', 'hold']);
    expect(sent.at(-1)).toEqual({ type: 'hold', tokenId: 'a' });
  });

  it('drops the plan and stops holding when the map no longer shows the token', () => {
    const { result, types, rerender, connection } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    // The GM changes scene while the plan waits for Done.
    rerender({ view: viewWith([{ id: 'z', x: 1, y: 1 }]), conn: connection() });
    expect(result.current.plan).toBeNull();
    const before = types().length;
    act(() => void vi.advanceTimersByTime(3000));
    expect(types().length).toBe(before);
  });

  it('shows the TV where the token is while it is dragged, and where it was put', () => {
    const { result, sent } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.dragging('a', { x: 3, y: 2 }, { x: 2, y: 2 }));
    expect(sent.at(-1)).toEqual({
      type: 'preview',
      tokenId: 'a',
      x: 3,
      y: 2,
      from: { x: 2, y: 2 },
    });
    expect(result.current.plan).toBeNull();
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    expect(sent.at(-1)).toEqual({
      type: 'preview',
      tokenId: 'a',
      x: 6,
      y: 4,
      from: { x: 2, y: 2 },
    });
    expect(result.current.plan).toEqual(plan({ x: 6, y: 4 }));
    expect(result.current.drag.plan).toEqual(plan({ x: 6, y: 4 }));
    // Diagonals count as one square each: four across, two down is four squares.
    expect(result.current.planSquares).toBe(4);
  });

  it('lets go of the token when the move is cancelled, and stops holding it', () => {
    const { result, sent, types } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    act(() => result.current.cancelMove());
    expect(sent.at(-1)).toEqual({ type: 'letGo', tokenId: 'a' });
    expect(result.current.plan).toBeNull();
    const before = types().length;
    act(() => void vi.advanceTimersByTime(3000));
    expect(types()).toHaveLength(before);
    // With nothing held, Cancel sends nothing.
    act(() => result.current.cancelMove());
    expect(types()).toHaveLength(before);
  });

  it('sends the move once on Done and waits for the map to show it', () => {
    const { result, sent, types, rerender, connection } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    act(() => result.current.confirmMove());
    expect(sent.at(-1)).toEqual({ type: 'drop', tokenId: 'a', x: 6, y: 4, from: { x: 2, y: 2 } });
    expect(result.current.plan).toMatchObject({ sending: true });
    act(() => result.current.confirmMove());
    expect(types().filter((t) => t === 'drop')).toHaveLength(1);
    // The token is still held while the move is on its way.
    act(() => void vi.advanceTimersByTime(1000));
    expect(sent.at(-1)).toEqual({ type: 'hold', tokenId: 'a' });
    // The map still shows it where it was: the plan stays.
    rerender({ view: viewWith(START), conn: connection() });
    expect(result.current.plan).toMatchObject({ sending: true });
    // The map shows it where it was sent: the move is done, and the hold stops.
    rerender({ view: viewWith([{ id: 'a', x: 6, y: 4 }, START[1]!]), conn: connection() });
    expect(result.current.plan).toBeNull();
    const before = types().length;
    act(() => void vi.advanceTimersByTime(3000));
    expect(types()).toHaveLength(before);
  });

  it('ends a sent move when the token leaves the map', () => {
    const { result, rerender, connection } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    act(() => result.current.confirmMove());
    rerender({ view: viewWith([START[1]!]), conn: connection() });
    expect(result.current.plan).toBeNull();
  });

  it('gives up on a sent move the map never shows, after four seconds', () => {
    const { result, types } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    act(() => result.current.confirmMove());
    act(() => void vi.advanceTimersByTime(3999));
    expect(result.current.plan).toMatchObject({ sending: true });
    act(() => void vi.advanceTimersByTime(1));
    expect(result.current.plan).toBeNull();
    // Nothing is let go: the move was sent, and the hold just stops.
    expect(types()).not.toContain('letGo');
    const before = types().length;
    act(() => void vi.advanceTimersByTime(3000));
    expect(types()).toHaveLength(before);
  });

  it('does not let go of a token whose move was already sent', () => {
    const { result, types } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    act(() => result.current.confirmMove());
    act(() => result.current.cancelMove());
    expect(types()).not.toContain('letGo');
    expect(result.current.plan).toBeNull();
  });

  it('treats Done on the square the token started from as a cancel', () => {
    const { result, sent, types } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 2, y: 2 })));
    act(() => result.current.confirmMove());
    expect(types()).not.toContain('drop');
    expect(sent.at(-1)).toEqual({ type: 'letGo', tokenId: 'a' });
    expect(result.current.plan).toBeNull();
    // Done with no plan does nothing.
    const before = types().length;
    act(() => result.current.confirmMove());
    expect(types()).toHaveLength(before);
  });

  it('drops the plan when the server ends the move, for this token only', () => {
    const { result, types, rerender, connection } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    rerender({ view: viewWith(START), conn: connection({ tokenId: 'b', n: 1 }) });
    expect(result.current.plan).toEqual(plan({ x: 6, y: 4 }));
    expect(result.current.drag.ended).toEqual({ tokenId: 'b', n: 1 });
    rerender({ view: viewWith(START), conn: connection({ tokenId: 'a', n: 2 }) });
    expect(result.current.plan).toBeNull();
    // The server already took the token back: nothing is let go, and the hold stops.
    expect(types()).not.toContain('letGo');
    const before = types().length;
    act(() => void vi.advanceTimersByTime(3000));
    expect(types()).toHaveLength(before);
  });

  it('drops a token that was grabbed but not yet put down when the server ends its move', () => {
    const { result, types, rerender, connection } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    rerender({ view: viewWith(START), conn: connection({ tokenId: 'a', n: 1 }) });
    const before = types().length;
    act(() => void vi.advanceTimersByTime(3000));
    expect(types()).toHaveLength(before);
  });

  it('lets go of a planned token when another is picked up', () => {
    const { result, sent } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    act(() => result.current.drag.begin('b', { x: 5, y: 5 }));
    expect(sent.slice(-2)).toEqual([
      { type: 'letGo', tokenId: 'a' },
      { type: 'grab', tokenId: 'b' },
    ]);
    expect(result.current.plan).toBeNull();
    act(() => void vi.advanceTimersByTime(1000));
    expect(sent.at(-1)).toEqual({ type: 'hold', tokenId: 'b' });
  });

  it('lets go of a token grabbed but never put down when another is picked up', () => {
    const { result, sent } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    // Dragged about, and never put down: the TV saw it, and no plan was made.
    act(() => result.current.drag.dragging('a', { x: 3, y: 2 }, { x: 2, y: 2 }));
    act(() => result.current.drag.begin('b', { x: 5, y: 5 }));
    // Letting go ends the first token's move where it started: nothing is dropped.
    expect(sent.filter((m) => m.type !== 'preview')).toEqual([
      { type: 'grab', tokenId: 'a' },
      { type: 'letGo', tokenId: 'a' },
      { type: 'grab', tokenId: 'b' },
    ]);
    expect(result.current.plan).toBeNull();
    // Only the second token is held from here on.
    act(() => void vi.advanceTimersByTime(1000));
    expect(sent.at(-1)).toEqual({ type: 'hold', tokenId: 'b' });
  });

  it('does not let go of a token whose move was sent when another is picked up', () => {
    const { result, sent, types } = setup();
    act(() => result.current.drag.begin('a', { x: 2, y: 2 }));
    act(() => result.current.drag.planned(plan({ x: 6, y: 4 })));
    act(() => result.current.confirmMove());
    act(() => result.current.drag.begin('b', { x: 5, y: 5 }));
    expect(types()).not.toContain('letGo');
    expect(sent.at(-1)).toEqual({ type: 'grab', tokenId: 'b' });
  });
});
