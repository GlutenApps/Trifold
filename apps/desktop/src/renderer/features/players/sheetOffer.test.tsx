import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SheetOffer, TableStatus } from '@trifold/api';
import { Combatant, TableNumbers, type PCCard } from '@trifold/schema';
import { useCampaignStore } from '../../stores/campaignStore';
import { useCombatStore } from '../../stores/combatStore';
import { useTableStore } from '../../stores/tableStore';
import { TABLE_OFF } from '../../test/setup';
import { blankPc } from '../campaign/CharacterEditors';
import { PlayerDevicesPop } from './PlayerDevices';
import { applyTablePicture, applyTableSheet, withSheetOffer } from './sheetOffer';
import { pcSyncValues } from './snapshot';

const brannoc: PCCard = {
  ...blankPc(),
  id: 'brannoc',
  name: 'Brannoc Hale',
  classText: 'Fighter',
  level: 4,
  maxHp: 31,
  currentHp: 30,
  ac: 16,
  spellSaveDc: 12,
  conditions: [{ id: 'x', name: 'Prone', appliedRound: 0 }],
  createdAt: '2026-11-23T00:00:00.000Z',
  updatedAt: '2026-11-23T00:00:00.000Z',
};

const levelUp: SheetOffer = {
  name: 'Brannoc Hale',
  numbers: TableNumbers.parse({
    classText: 'Fighter',
    level: 5,
    maxHp: 24,
    ac: 16,
    initiativeBonus: 1,
    saves: { str: 6 },
  }),
  sheetUrl: 'https://example.test/brannoc',
};

describe('sheet updates on the GM’s side (ADR 0071)', () => {
  it('writes the numbers and leaves play state alone, current HP held under the new maximum', () => {
    const next = withSheetOffer(brannoc, levelUp);
    expect(next).toMatchObject({
      name: 'Brannoc Hale',
      level: 5,
      maxHp: 24,
      currentHp: 24,
      sheetUrl: 'https://example.test/brannoc',
      conditions: brannoc.conditions,
    });
    expect(next).not.toHaveProperty('spellSaveDc');
    // A card at full HP stays full: no current HP is invented.
    const { currentHp: _hp, ...full } = brannoc;
    expect(withSheetOffer(full, levelUp)).not.toHaveProperty('currentHp');
  });

  it('leaves a wound as it is under a higher maximum', () => {
    const higher = { ...levelUp, numbers: { ...levelUp.numbers, maxHp: 40 } };
    expect(withSheetOffer(brannoc, higher)).toMatchObject({ maxHp: 40, currentHp: 30 });
  });

  it('applies an accepted offer through the campaign store', () => {
    const savePc = vi.fn(async (pc: PCCard) => pc);
    useCampaignStore.setState({
      current: { campaign: { id: 'c1' }, pcs: [brannoc], scenes: [] } as never,
      savePc: savePc as never,
    });
    applyTableSheet({ deviceLabel: 'Sam', pcId: 'brannoc', offer: levelUp });
    expect(savePc).toHaveBeenCalledWith(expect.objectContaining({ id: 'brannoc', level: 5 }));
    savePc.mockClear();
    applyTableSheet({ deviceLabel: 'Sam', pcId: 'gone', offer: levelUp });
    expect(savePc).not.toHaveBeenCalled();
  });
});

describe('a player’s character picture (ADR 0101)', () => {
  it('becomes the card’s portrait, once for the same picture', async () => {
    const savePc = vi.fn(async (pc: PCCard) => pc);
    const withPicture = { ...brannoc, portrait: 'tokens/01OLD.png' };
    useCampaignStore.setState({
      current: { campaign: { id: 'c1' }, pcs: [withPicture], scenes: [] } as never,
      savePc: savePc as never,
    });
    const event = { deviceLabel: 'Sam', pcId: 'brannoc', path: 'tokens/01NEW.webp' };
    await applyTablePicture(event);
    expect(savePc).toHaveBeenCalledWith({ ...withPicture, portrait: 'tokens/01NEW.webp' });
    savePc.mockClear();
    await applyTablePicture({ ...event, path: 'tokens/01OLD.png' });
    await applyTablePicture({ ...event, pcId: 'gone' });
    expect(savePc).not.toHaveBeenCalled();
  });
});

describe('a status played away from the table (ADR 0090)', () => {
  const away: SheetOffer = {
    ...levelUp,
    status: {
      currentHp: 9,
      tempHp: 3,
      conditions: [{ name: 'Prone' }, { name: 'Exhaustion', level: 2 }],
    },
  };

  it('writes them to the card, keeping a condition it already has, and full HP as none', () => {
    const next = withSheetOffer(brannoc, away);
    expect(next).toMatchObject({ currentHp: 9, tempHp: 3 });
    expect(next.conditions).toEqual([
      brannoc.conditions![0],
      { id: expect.any(String), name: 'Exhaustion', level: 2, appliedRound: 0 },
    ]);
    const healed = withSheetOffer(brannoc, {
      ...levelUp,
      status: { currentHp: 40, tempHp: 0, conditions: [] },
    });
    expect(healed).not.toHaveProperty('currentHp');
    expect(healed).not.toHaveProperty('tempHp');
    expect(healed).not.toHaveProperty('conditions');
  });
});

describe('a status accepted while its character is in the fight (ADR 0090)', () => {
  const fighter = (hp: { current: number; max: number; temp: number }) =>
    Combatant.parse({
      id: 'k',
      name: 'Brannoc Hale',
      maskedName: 'Brannoc Hale',
      ref: { kind: 'pc', pcId: 'brannoc', name: 'Brannoc Hale' },
      role: 'ally',
      hp,
      ac: 16,
    });
  const accept = (hp: { current: number; max: number; temp: number }, offer: SheetOffer) => {
    useCampaignStore.setState({
      current: { campaign: { id: 'c1' }, pcs: [brannoc], scenes: [] } as never,
      savePc: vi.fn(async (pc: PCCard) => pc) as never,
    });
    useCombatStore.setState({
      encounterId: 'e',
      state: {
        round: 1,
        turnIndex: 0,
        combatants: [fighter(hp)],
        log: [],
        startedAt: '2026-11-23T00:00:00.000Z',
      },
      pendingDamage: [],
    });
    void applyTableSheet({ deviceLabel: 'Sam', pcId: 'brannoc', offer });
    return useCombatStore.getState().state!.combatants[0]!.hp;
  };
  const status = (currentHp: number, tempHp: number): SheetOffer => ({
    ...levelUp,
    status: { currentHp, tempHp, conditions: [] },
  });

  it('brings the combatant to the offered HP under the new maximum, then the temp HP', () => {
    // Damage: 30 is held at the new maximum of 24 first, so 15 comes off, not 21.
    expect(accept({ current: 30, max: 31, temp: 5 }, status(9, 3))).toEqual({
      current: 9,
      max: 24,
      temp: 3,
    });
    // Healing, and an offer over the new maximum stops at it.
    expect(accept({ current: 4, max: 31, temp: 0 }, status(40, 0))).toEqual({
      current: 24,
      max: 24,
      temp: 0,
    });
    // The same HP: only the temp HP changes.
    expect(accept({ current: 9, max: 31, temp: 5 }, status(9, 2))).toEqual({
      current: 9,
      max: 24,
      temp: 2,
    });
  });
});

describe('a character a player brought (ADR 0072, ADR 0093)', () => {
  it('makes a card that knows its character and hands it to the player', async () => {
    const savePc = vi.fn(async (pc: PCCard) => ({ ...pc, id: 'new-pc' }));
    useCampaignStore.setState({
      current: { campaign: { id: 'c1' }, pcs: [], scenes: [] } as never,
      savePc: savePc as never,
    });
    await applyTableSheet({
      deviceLabel: 'Sam',
      pcId: null,
      offer: levelUp,
      requestId: 'r9',
      character: 'K1',
    });
    expect(savePc).toHaveBeenCalledWith(
      expect.objectContaining({ id: '', name: 'Brannoc Hale', level: 5, character: 'K1' }),
    );
    expect(window.trifold.table.grantNewPc).toHaveBeenCalledWith('r9', 'new-pc', true);
  });

  it('gives back the card the campaign already has for that character', async () => {
    const savePc = vi.fn(async (pc: PCCard) => pc);
    useCampaignStore.setState({
      current: {
        campaign: { id: 'c1' },
        pcs: [{ ...brannoc, character: 'K1', playerControllable: false }],
        scenes: [],
      } as never,
      savePc: savePc as never,
    });
    await applyTableSheet({
      deviceLabel: 'Sam',
      pcId: null,
      offer: levelUp,
      requestId: 'r9',
      character: 'K1',
    });
    expect(savePc).not.toHaveBeenCalled();
    expect(window.trifold.table.grantNewPc).toHaveBeenCalledWith('r9', 'brannoc', false);
  });

  it('brings back a card that left the campaign, and the GM is told (ADR 0093)', async () => {
    const savePc = vi.fn(async (pc: PCCard) => pc);
    const gone = {
      ...brannoc,
      character: 'K1',
      left: { at: '2026-12-07T00:00:00.000Z', by: 'gm' },
    };
    useCampaignStore.setState({
      current: { campaign: { id: 'c1' }, pcs: [gone], scenes: [] } as never,
      savePc: savePc as never,
    });
    await applyTableSheet({
      deviceLabel: 'Sam',
      pcId: null,
      offer: levelUp,
      requestId: 'r9',
      character: 'K1',
    });
    expect(savePc).toHaveBeenCalledTimes(1);
    expect(savePc.mock.calls[0]![0]).not.toHaveProperty('left');
    expect(window.trifold.table.grantNewPc).toHaveBeenCalledWith('r9', 'brannoc', true);
  });

  it('teaches a card its character when a sheet for it says so', () => {
    const savePc = vi.fn(async (pc: PCCard) => pc);
    useCampaignStore.setState({
      current: { campaign: { id: 'c1' }, pcs: [brannoc], scenes: [] } as never,
      savePc: savePc as never,
    });
    void applyTableSheet({ deviceLabel: 'Sam', pcId: 'brannoc', offer: levelUp, character: 'K1' });
    expect(savePc).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'brannoc', character: 'K1' }),
    );
  });
});

describe('players’ changes in the Player devices pop-up (ADR 0093)', () => {
  const ON: TableStatus = {
    ...TABLE_OFF,
    state: 'on',
    campaignId: 'c1',
    port: 8130,
    urls: ['http://192.168.1.23:8130'],
    startedAt: new Date().toISOString(),
    anyConnected: true,
    sheetNotices: [
      {
        id: 'n1',
        at: '2026-12-07T18:00:00.000Z',
        from: 'Sam',
        pcId: 'brannoc',
        name: 'Brannoc Hale',
        changes: ['Level 4 → 5', 'Max HP 31 → 38'],
        conflicts: [{ field: 'ac', label: 'AC', sheet: '17', card: '15' }],
      },
    ],
  };

  beforeEach(() => {
    useCampaignStore.setState({
      current: {
        campaign: {
          id: 'c1',
          slug: 'g',
          name: 'Greyford',
          settings: { tokenStyle: 'engraved', summonable: [] },
        },
        pcs: [brannoc],
        npcs: [],
        scenes: [],
        encounters: [],
        notes: [],
        adventures: [],
        counters: [],
        timers: [],
        pinnedRolls: [],
        sessions: [],
      } as never,
    });
    useTableStore.setState({ status: ON, joinOnTv: false, error: null });
    vi.mocked(window.trifold.table.pickSheet).mockResolvedValue(ON);
    vi.mocked(window.trifold.table.readSheetNotice).mockResolvedValue(ON);
  });

  it('shows what changed, puts the dot on the button, and has no Dismiss', () => {
    render(<PlayerDevicesPop open onToggle={() => undefined} onClose={() => undefined} />);
    expect(screen.getByTestId('devices-waiting')).toBeInTheDocument();
    const notice = screen.getByTestId('sheet-notice');
    expect(notice).toHaveTextContent('Sam’s changes to Brannoc Hale');
    expect(notice).toHaveTextContent('Level 4 → 5 · Max HP 31 → 38');
    expect(within(notice).queryByRole('button', { name: /dismiss/i })).toBeNull();
  });

  it('has the GM pick a value both sides changed before Got it', async () => {
    render(<PlayerDevicesPop open onToggle={() => undefined} onClose={() => undefined} />);
    const notice = screen.getByTestId('sheet-notice');
    expect(notice).toHaveTextContent('AC: Sam’s sheet 17 · the table 15');
    const gotIt = within(notice).getByRole('button', { name: /^Got it/ });
    expect(gotIt).toBeDisabled();
    await act(async () => {
      fireEvent.click(within(notice).getByRole('button', { name: 'Use Sam’s AC 17' }));
    });
    expect(window.trifold.table.pickSheet).toHaveBeenCalledWith('n1', 'ac', 'sheet');
    await act(async () => {
      fireEvent.click(within(notice).getByRole('button', { name: 'Keep the table’s AC 15' }));
    });
    expect(window.trifold.table.pickSheet).toHaveBeenCalledWith('n1', 'ac', 'card');
  });

  it('shows the pick once made, and reads the notice', async () => {
    useTableStore.setState({
      status: {
        ...ON,
        sheetNotices: [
          {
            ...ON.sheetNotices![0]!,
            conflicts: [{ field: 'ac', label: 'AC', sheet: '17', card: '15', picked: 'card' }],
          },
        ],
      },
    });
    render(<PlayerDevicesPop open onToggle={() => undefined} onClose={() => undefined} />);
    const notice = screen.getByTestId('sheet-notice');
    expect(notice).toHaveTextContent('kept 15');
    expect(within(notice).queryByRole('button', { name: /^Use/ })).toBeNull();
    await act(async () => {
      fireEvent.click(within(notice).getByRole('button', { name: /^Got it/ }));
    });
    expect(window.trifold.table.readSheetNotice).toHaveBeenCalledWith('n1');
  });

  it('says who brought a new character, with no Add or Dismiss', () => {
    useTableStore.setState({
      status: {
        ...ON,
        sheetNotices: [
          {
            id: 'n2',
            at: '2026-12-07T18:00:00.000Z',
            from: 'Wren’s laptop',
            pcId: 'wren',
            name: 'Wren',
            changes: ['Fighter · AC 16 · 24 HP'],
            conflicts: [],
            event: 'added',
          },
        ],
      },
    });
    render(<PlayerDevicesPop open onToggle={() => undefined} onClose={() => undefined} />);
    const notice = screen.getByTestId('sheet-notice');
    expect(notice).toHaveTextContent('Wren’s laptop brought Wren');
    expect(notice).toHaveTextContent('Fighter · AC 16 · 24 HP');
    expect(within(notice).getAllByRole('button')).toHaveLength(1);
  });
});

describe('a sheet change and the GM’s own change at the same moment (audit 2026-12-13)', () => {
  // Main planned from its copy of the card (`seen`); the GM changed the card before it arrived.
  const seen = pcSyncValues(brannoc);
  const gmChanged: PCCard = {
    ...brannoc,
    ac: 18,
    currentHp: 20,
    conditions: [...brannoc.conditions!, { id: 'g', name: 'Grappled', appliedRound: 0 }],
  };
  const offer: SheetOffer = {
    ...withSheetOffer(brannoc, levelUp),
    numbers: { ...seen.numbers, level: 5, classText: 'Fighter 5' },
    status: { currentHp: 25, tempHp: 0, conditions: [{ name: 'Poisoned' }] },
  };
  const fields = ['classText', 'level', 'currentHp', 'conditions'] as const;

  const savedFrom = (card: PCCard, fighter?: Combatant) => {
    const savePc = vi.fn(async (pc: PCCard) => pc);
    useCampaignStore.setState({
      current: { campaign: { id: 'c1' }, pcs: [card], scenes: [] } as never,
      savePc: savePc as never,
    });
    useCombatStore.setState({
      encounterId: fighter ? 'e' : null,
      state: fighter
        ? { round: 1, turnIndex: 0, combatants: [fighter], log: [], startedAt: card.createdAt }
        : null,
      pendingDamage: [],
    } as never);
    void applyTableSheet({
      deviceLabel: 'Sam',
      pcId: 'brannoc',
      offer: { ...offer, name: offer.name },
      fields: [...fields],
      seen,
    });
    return savePc.mock.calls[0]![0];
  };

  it('writes only the sheet’s changes, keeping what the GM changed meanwhile', () => {
    const saved = savedFrom(gmChanged);
    expect(saved).toMatchObject({ level: 5, classText: 'Fighter 5', ac: 18, currentHp: 15 });
    expect(saved.conditions!.map((c) => c.name)).toEqual(['Grappled', 'Poisoned']);
    // The condition the GM added keeps its own id.
    expect(saved.conditions![0]!.id).toBe('g');
  });

  it('in a fight, moves the combatant by the sheet’s HP change from where it is now', () => {
    const fighter = Combatant.parse({
      id: 'k',
      name: 'Brannoc Hale',
      maskedName: 'Brannoc Hale',
      ref: { kind: 'pc', pcId: 'brannoc', name: 'Brannoc Hale' },
      role: 'ally',
      hp: { current: 12, max: 31, temp: 0 },
      ac: 16,
    });
    savedFrom(brannoc, fighter);
    // The sheet took 5 off the 30 main saw; the fight had already brought it to 12.
    expect(useCombatStore.getState().state!.combatants[0]!.hp.current).toBe(7);
  });
});
