import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreatureView, JoinedSummary } from '@trifold/api';
import { blankSheet } from '@trifold/rules';
import { CHARACTER_SCHEMA_VERSION, type Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useConcentrationCalls } from '../../stores/concentrationCallStore';
import { useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { useTableConcentration } from './tableConcentration';

const maren = (concentrating: string | null): Character => ({
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K1',
  name: 'Maren',
  kind: 'trifold',
  edition: '2024',
  numbers: {
    classText: 'Cleric 5',
    level: 5,
    maxHp: 40,
    ac: 16,
    initiativeBonus: 0,
    speed: 30,
    passives: { perception: 14, insight: 14, investigation: 10 },
    saves: {},
  },
  sheet: { ...blankSheet(), ...(concentrating ? { concentrating: { name: concentrating } } : {}) },
  notes: '',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
});

const campaign: JoinedSummary = {
  campaignId: 'c1',
  campaignName: 'Greyford',
  displayName: 'Sam',
  sheets: [{ pcId: 'p1', characterId: 'K1' }],
  joinedAt: '2026-11-23T00:00:00.000Z',
  lastLiveAt: null,
  openedAt: null,
  claimed: true,
};

/** The connection with the PC at `current` HP (of 40) and `temp` temporary HP. */
const at = (current: number, temp = 0, link: Connection['link'] = 'open'): Connection =>
  ({
    link,
    view: {
      mine: [
        { kind: 'pc', id: 'p1', name: 'Maren', hp: { current, max: 40, temp } } as CreatureView,
      ],
    },
    error: null,
    send: vi.fn(),
  }) as unknown as Connection;

describe('concentration at the table (ADR 0083)', () => {
  beforeEach(() => {
    useJoinedStore.setState({ current: campaign, joined: [campaign] });
    useConcentrationCalls.setState({ calls: {} });
  });

  const start = (character: Character) => {
    useCharacterStore.setState({ characters: [character], loaded: true });
    return renderHook(({ conn }) => useTableConcentration(conn), {
      initialProps: { conn: at(40) },
    });
  };

  it('puts the save’s DC on the sheet when the table records damage', () => {
    const hook = start(maren('Bless'));
    hook.rerender({ conn: at(26) });
    expect(useConcentrationCalls.getState().calls['K1']).toMatchObject({ dc: 10 });
    // Healing asks nothing more; more damage asks again, from the view before it.
    useConcentrationCalls.getState().clear('K1');
    hook.rerender({ conn: at(30) });
    expect(useConcentrationCalls.getState().calls['K1']).toBeUndefined();
    hook.rerender({ conn: at(6) });
    expect(useConcentrationCalls.getState().calls['K1']).toMatchObject({ dc: 12 });
  });

  it('ends concentration at 0 HP, and says which spell ended', () => {
    const hook = start(maren('Bless'));
    hook.rerender({ conn: at(0) });
    expect(useCharacterStore.getState().characters[0]!.sheet!.concentrating).toBeUndefined();
    expect(useConcentrationCalls.getState().calls['K1']).toMatchObject({ ended: 'Bless' });
  });

  it('asks nothing of a character not concentrating, nor for what happened while apart', () => {
    const quiet = start(maren(null));
    quiet.rerender({ conn: at(20) });
    expect(useConcentrationCalls.getState().calls).toEqual({});
    quiet.unmount();

    const hook = start(maren('Bless'));
    // Disconnected, then back with less HP: the first view after connecting is the start.
    hook.rerender({ conn: at(40, 0, 'connecting') });
    hook.rerender({ conn: at(12) });
    expect(useConcentrationCalls.getState().calls).toEqual({});
  });
});
