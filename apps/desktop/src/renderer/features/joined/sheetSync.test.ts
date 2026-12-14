import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatureView, JoinedSummary } from '@trifold/api';
import { sheetSyncValues, type SyncBase, type SyncValues } from '@trifold/rules';
import type { Character, SyncNotice } from '@trifold/schema';
import type { Connection } from '../../../playerUi/connection';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import { useAppStore } from '../../stores/appStore';
import { savedJoined, syncRound, useSheetSync } from './sheetSync';

const pip = (numbers: Partial<Record<'level' | 'ac', number>> = {}) =>
  ({
    id: 'K1',
    kind: 'external',
    name: 'Pip',
    numbers: {
      classText: 'Bard 3',
      level: 3,
      maxHp: 20,
      ac: 13,
      initiativeBonus: 2,
      speed: 30,
      passives: { perception: 11, insight: 13, investigation: 10 },
      saves: {},
      ...numbers,
    },
  }) as unknown as Character;

const at = (c: Character, numbers: Partial<Record<'level' | 'ac', number>>): SyncValues => {
  const v = sheetSyncValues(c);
  return { ...v, numbers: { ...v.numbers, ...numbers } };
};

const pc = (pending?: string[]) =>
  ({ kind: 'pc', id: 'p1', name: 'Pip', ...(pending ? { pending } : {}) }) as CreatureView;

function round(o: {
  character: Character;
  card: SyncValues;
  synced: SyncBase | null;
  pending?: string[];
  notices?: SyncNotice[];
  taken?: Map<string, string>;
}) {
  const send = vi.fn();
  const change = vi.fn();
  syncRound({
    campaignId: 'c1',
    pc: pc(o.pending),
    card: o.card,
    character: o.character,
    synced: o.synced,
    notices: o.notices ?? [],
    first: true,
    sent: new Map(),
    ...(o.taken ? { taken: o.taken } : {}),
    send,
    change,
  });
  return { send, change };
}

describe('keeping a paired sheet in step with its PC card (ADR 0093)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends a new pairing’s numbers to the table and tells the player nothing', () => {
    const character = pip();
    const { send, change } = round({ character, card: at(character, { ac: 15 }), synced: null });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sheetOffer', creatureId: 'p1', base: expect.any(Object) }),
    );
    expect(send.mock.calls[0]![0].offer.numbers.ac).toBe(13);
    expect(send.mock.calls[0]![0].offer).not.toHaveProperty('status');
    expect(change).not.toHaveBeenCalled();
    expect(window.trifold.joined.addNotice).not.toHaveBeenCalled();
    expect(window.trifold.joined.keepSynced).toHaveBeenCalled();
  });

  it('takes what only the GM changed onto the sheet and tells the player', () => {
    const character = pip();
    const mine = sheetSyncValues(character);
    const { send, change } = round({
      character,
      card: at(character, { level: 4 }),
      synced: { sheet: mine, card: mine },
    });
    expect(send).not.toHaveBeenCalled();
    expect(change).toHaveBeenCalledWith(
      'K1',
      expect.objectContaining({ numbers: expect.objectContaining({ level: 4 }) }),
    );
    expect(window.trifold.joined.addNotice).toHaveBeenCalledWith('c1', {
      pcId: 'p1',
      name: 'Pip',
      from: '',
      changes: ['Level 3 → 4'],
      conflicts: [],
    });
    const kept = vi.mocked(window.trifold.joined.keepSynced).mock.calls[0]![3];
    expect(kept.card.numbers.level).toBe(4);
    expect(kept.sheet.numbers.level).toBe(4);
  });

  it('takes the same card values once, though the sheet holds them differently', () => {
    // The round runs again before the sheet's own value matches the card's (current HP held
    // under the sheet's max HP, say): it must not write the sheet again and again.
    const character = pip();
    const mine = sheetSyncValues(character);
    const taken = new Map<string, string>();
    const card = at(character, { level: 4 });
    const first = round({ character, card, synced: { sheet: mine, card: mine }, taken });
    const again = round({ character, card, synced: { sheet: mine, card: mine }, taken });
    expect(first.change).toHaveBeenCalledOnce();
    expect(again.change).not.toHaveBeenCalled();
  });

  it('takes the same card values once in a round that also sends the sheet’s', () => {
    // The card changed its AC while the sheet changed its level: one round takes and sends.
    const character = pip();
    const mine = sheetSyncValues(character);
    const before = { ...mine, numbers: { ...mine.numbers, level: 2 } };
    const taken = new Map<string, string>();
    const card = { ...before, numbers: { ...before.numbers, ac: 15 } };
    const synced = { sheet: before, card: before };
    const first = round({ character, card, synced, taken });
    expect(first.send).toHaveBeenCalledOnce();
    const again = round({ character, card, synced, taken });
    expect(first.change).toHaveBeenCalledOnce();
    expect(again.change).not.toHaveBeenCalled();
  });

  /**
   * Rounds as the hook runs them on one connection: the store takes each change, each round
   * reads the base the last one left, and what was taken or sent is remembered across them.
   */
  function table(start: Character) {
    let character = start;
    let card = sheetSyncValues(start);
    let synced: SyncBase | null = { sheet: card, card };
    const sent = new Map<string, string>();
    const taken = new Map<string, string>();
    const offers: number[] = [];
    let changes = 0;
    const run = () => {
      const next = syncRound({
        campaignId: 'c1',
        pc: pc(),
        card,
        character,
        synced,
        notices: [],
        first: false,
        sent,
        taken,
        send: (msg) => {
          if (msg.type === 'sheetOffer') offers.push(msg.offer.numbers.ac);
        },
        change: (_id, patch) => {
          changes += 1;
          character = { ...character, ...patch };
        },
      });
      if (next) synced = next;
    };
    return {
      /** The GM sets the card's AC, and the rounds run until nothing more happens. */
      gm(ac: number) {
        card = at(character, { ac });
        run();
        run();
      },
      /** The player sets the sheet's AC; the GM's table takes the offer onto the card. */
      player(ac: number) {
        character = { ...character, numbers: { ...character.numbers!, ac } } as Character;
        run();
        card = { ...card, numbers: { ...card.numbers, ac } };
        run();
      },
      ac: () => character.numbers!.ac,
      changes: () => changes,
      offers,
    };
  }

  it('takes a value the card goes back to after the sheet changed it', () => {
    const t = table(pip());
    t.gm(15);
    expect(t.ac()).toBe(15);
    t.player(11);
    expect(t.offers).toEqual([11]);
    t.gm(15);
    expect(t.ac()).toBe(15);
    expect(t.changes()).toBe(2);
  });

  it('sends a value the sheet goes back to after the card changed it', () => {
    const t = table(pip());
    t.player(16);
    t.gm(12);
    expect(t.ac()).toBe(12);
    t.player(16);
    expect(t.offers).toEqual([16, 16]);
  });

  it('tells the player once that the GM is choosing, and sends nothing more for it', () => {
    const character = pip();
    const base = at(character, { ac: 14 });
    const card = at(character, { ac: 15 });
    const { send, change } = round({
      character,
      card,
      synced: { sheet: base, card: base },
      pending: ['ac'],
    });
    expect(send).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    expect(window.trifold.joined.addNotice).toHaveBeenCalledWith('c1', {
      pcId: 'p1',
      name: 'Pip',
      from: '',
      changes: [],
      conflicts: [{ field: 'ac', label: 'AC', sheet: '13', card: '15' }],
    });
    vi.clearAllMocks();
    const told: SyncNotice = {
      id: 'n1',
      at: '2026-12-07T00:00:00.000Z',
      pcId: 'p1',
      name: 'Pip',
      from: '',
      changes: [],
      conflicts: [{ field: 'ac', label: 'AC', sheet: '13', card: '15' }],
    };
    round({
      character,
      card,
      synced: { sheet: base, card: base },
      pending: ['ac'],
      notices: [told],
    });
    expect(window.trifold.joined.addNotice).not.toHaveBeenCalled();
  });

  it('takes the GM’s pick onto the sheet once it is no longer pending, and marks the notice', () => {
    const character = pip();
    const base = at(character, { ac: 14 });
    const told: SyncNotice = {
      id: 'n1',
      at: '2026-12-07T00:00:00.000Z',
      pcId: 'p1',
      name: 'Pip',
      from: '',
      changes: [],
      conflicts: [{ field: 'ac', label: 'AC', sheet: '13', card: '15' }],
    };
    const { send, change } = round({
      character,
      card: at(character, { ac: 15 }),
      synced: { sheet: base, card: base },
      notices: [told],
    });
    expect(change).toHaveBeenCalledWith(
      'K1',
      expect.objectContaining({ numbers: expect.objectContaining({ ac: 15 }) }),
    );
    expect(window.trifold.joined.setNotice).toHaveBeenCalledWith('c1', 'n1', {
      ...told,
      conflicts: [{ ...told.conflicts[0], picked: 'card' }],
    });
    expect(send).not.toHaveBeenCalled();
  });
});

describe('rounds that come before the last one’s base is saved (ADR 0093)', () => {
  it('reads from the base the last round worked out, not the stored one it replaces', () => {
    // In step at AC 15; the player makes it 13 and the card takes it. Before joined.json has the
    // base at 13, the player puts it back to 15: that is the player's change, sent to the card,
    // not the card's 13 to take back onto the sheet.
    const at15 = pip({ ac: 15 });
    const inStep = sheetSyncValues(at15);
    vi.mocked(window.trifold.joined.keepSynced).mockReturnValue(new Promise(() => undefined));
    useJoinedStore.setState({
      current: {
        campaignId: 'c1',
        sheets: [{ pcId: 'p1', characterId: 'K1', synced: { sheet: inStep, card: inStep } }],
        notices: [],
      } as unknown as JoinedSummary,
    });
    const send = vi.fn();
    const change = vi.fn();
    useCharacterStore.setState({ characters: [pip({ ac: 13 })], loaded: true, change });
    const conn = (card: SyncValues) =>
      ({
        link: 'open',
        view: { mine: [{ ...pc(), card }] },
        send,
        sheetAnswer: null,
      }) as unknown as Connection;
    const { rerender } = renderHook((c: Connection) => useSheetSync(c), {
      initialProps: conn(inStep),
    });
    expect(send.mock.calls.at(-1)![0].offer.numbers.ac).toBe(13);

    rerender(conn(at(at15, { ac: 13 })));
    useCharacterStore.setState({ characters: [at15] });
    rerender(conn(at(at15, { ac: 13 })));
    expect(change).not.toHaveBeenCalled();
    expect(send.mock.calls.at(-1)![0].offer.numbers.ac).toBe(15);
  });
  it('keeps reading from the newest base through many rounds while saves do not land', () => {
    const at15 = pip({ ac: 15 });
    const inStep = sheetSyncValues(at15);
    vi.mocked(window.trifold.joined.keepSynced).mockReturnValue(new Promise(() => undefined));
    useJoinedStore.setState({
      current: {
        campaignId: 'c1',
        sheets: [{ pcId: 'p1', characterId: 'K1', synced: { sheet: inStep, card: inStep } }],
        notices: [],
      } as unknown as JoinedSummary,
    });
    const send = vi.fn();
    const change = vi.fn();
    useCharacterStore.setState({ characters: [at15], loaded: true, change });
    const conn = (card: SyncValues) =>
      ({
        link: 'open',
        view: { mine: [{ ...pc(), card }] },
        send,
        sheetAnswer: null,
      }) as unknown as Connection;
    const { rerender } = renderHook((c: Connection) => useSheetSync(c), {
      initialProps: conn(inStep),
    });
    // The player changes AC again and again; each change reaches the card before the next.
    let card = inStep;
    // Nine new bases while none is saved: more than the chain used to keep.
    for (let ac = 16; ac < 25; ac += 1) {
      const sheet = pip({ ac });
      useCharacterStore.setState({ characters: [sheet] });
      rerender(conn(card));
      card = at(at15, { ac });
      rerender(conn(card));
    }
    // In step at 24; the player puts it back to 15, the stored base's value. That is the
    // player's change for the card, not the card's 24 to take back onto the sheet.
    useCharacterStore.setState({ characters: [at15] });
    rerender(conn(card));
    expect(change).not.toHaveBeenCalled();
    expect(send.mock.calls.at(-1)![0].offer.numbers.ac).toBe(15);
  });
});

describe('a sync write that fails', () => {
  it('shows in the console’s banner rather than going unhandled', async () => {
    useAppStore.setState({ error: null });
    await savedJoined(Promise.reject(new Error('The disk is full.')));
    expect(useAppStore.getState().error).toContain('The disk is full.');
    useAppStore.setState({ error: null });
  });
});
