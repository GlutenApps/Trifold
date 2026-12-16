import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JoinedSummary } from '@trifold/api';
import { blankSheet, type TalkState } from '@trifold/rules';
import type { Character, Message } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { resetHandoffNotes, useItemHandoffs } from './itemHandoffs';

const pip = (): Character =>
  ({ id: 'K1', name: 'Pip', kind: 'trifold', sheet: blankSheet() }) as unknown as Character;

/** An item the GM gave, taken by PC p1 onto Pip's sheet. */
const taken = (id: string, name: string): Message =>
  ({
    id,
    at: '2026-12-16T10:00:00.000Z',
    from: 'gm',
    attachment: {
      kind: 'item',
      name,
      quantity: 2,
      state: 'taken',
      taken: { by: 'p1', at: '2026-12-16T10:01:00.000Z', characterId: 'K1' },
    },
  }) as Message;

const conn = (messages: Message[]): Connection =>
  ({
    link: 'open',
    talk: {
      party: [],
      list: [{ id: 'd1', kind: 'direct', members: ['p1'], messages }],
    } as unknown as TalkState,
  }) as unknown as Connection;

/** Lets the saves and the note finish. */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 0)));

const save = () => vi.mocked(window.trifold.characters.save);
const note = () => vi.mocked(window.trifold.joined.noteHandoffs);

describe('items given in messages, on this Library’s sheets (audit msg-player#7)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetHandoffNotes();
    vi.mocked(window.trifold.joined.handoffs).mockResolvedValue([]);
    useCharacterStore.setState({ characters: [pip()], loaded: true, error: null });
    useJoinedStore.setState({
      current: {
        campaignId: 'c1',
        sheets: [{ pcId: 'p1', characterId: 'K1', synced: null }],
      } as unknown as JoinedSummary,
    });
  });
  afterEach(() => resetHandoffNotes());

  it('notes an item taken only once the sheet it went onto is written', async () => {
    const order: string[] = [];
    save().mockImplementation(async (c) => {
      order.push('save');
      return c;
    });
    note().mockImplementation(async () => {
      order.push('note');
    });
    renderHook(() => useItemHandoffs(conn([taken('05', 'Rope')])));
    await settle();
    await settle();
    expect(order).toEqual(['save', 'note']);
    expect(note()).toHaveBeenCalledWith('c1', ['05:in']);
    const sheet = useCharacterStore.getState().characters[0]!.sheet!;
    expect(JSON.stringify(sheet)).toContain('Rope');
  });

  it('does not note it while the sheet’s write has failed', async () => {
    save().mockRejectedValue(new Error('the file is held'));
    renderHook(() => useItemHandoffs(conn([taken('05', 'Rope')])));
    await settle();
    await settle();
    expect(save()).toHaveBeenCalled();
    expect(note()).not.toHaveBeenCalled();
  });

  it('says so where the sheets are when the note fails, and notes it with the next one', async () => {
    note().mockRejectedValueOnce(new Error('handoffs.json is held'));
    const { rerender } = renderHook(({ c }) => useItemHandoffs(c), {
      initialProps: { c: conn([taken('05', 'Rope')]) },
    });
    await settle();
    await settle();
    expect(useCharacterStore.getState().error).toMatch(/may be added again/);
    // The next item taken: the first, still waiting for its note, goes with it, done once.
    rerender({ c: conn([taken('05', 'Rope'), taken('06', 'Lantern')]) });
    await settle();
    await settle();
    expect(note()).toHaveBeenLastCalledWith('c1', ['05:in', '06:in']);
    const text = JSON.stringify(useCharacterStore.getState().characters[0]!.sheet);
    expect(text.match(/Rope/g)).toHaveLength(1);
  });
});
