import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JoinedSummary } from '@trifold/api';
import { CHARACTER_SCHEMA_VERSION, type Character } from '@trifold/schema';
import { useCharacterStore } from '../../stores/characterStore';
import { useJoinedStore } from '../../stores/joinedStore';
import type { Connection } from '../../../playerUi/connection';
import { SETTLE_MS, useCampaignCharacters } from './campaignCharacters';

const pip = (extra: Partial<Character> = {}): Character => ({
  schemaVersion: CHARACTER_SCHEMA_VERSION,
  id: 'K1',
  name: 'Pip',
  kind: 'external',
  edition: '2024',
  numbers: {
    classText: 'Rogue 3',
    level: 3,
    maxHp: 20,
    ac: 13,
    initiativeBonus: 2,
    speed: 30,
    passives: { perception: 11, insight: 13, investigation: 10 },
    saves: {},
  },
  campaign: { campaignId: 'c1', name: 'Greyford' },
  notes: '',
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

const campaign = (sheets: JoinedSummary['sheets'] = []): JoinedSummary => ({
  campaignId: 'c1',
  campaignName: 'Greyford',
  displayName: 'Sam',
  sheets,
  joinedAt: '2026-11-23T00:00:00.000Z',
  lastLiveAt: null,
  openedAt: null,
  claimed: true,
});

const conn = (over: Partial<Connection> = {}): Connection => ({
  link: 'open',
  view: null,
  error: null,
  clearError: vi.fn(),
  waiting: null,
  released: null,
  clearReleased: vi.fn(),
  dragEnded: null,
  sheetAnswer: null,
  addsCharacters: true,
  takesPictures: false,
  messages: false,
  tableVersion: null,
  confirmsEdits: false,
  refused: null,
  talk: null,
  seedTalk: () => undefined,
  markRead: () => undefined,
  send: vi.fn(),
  sendMessage: vi.fn(async () => undefined),
  ...over,
});

/** Lets the settle pass, and the saves it starts land. */
async function settle() {
  await act(async () => {
    vi.advanceTimersByTime(SETTLE_MS);
  });
  for (let i = 0; i < 5; i++) await act(async () => Promise.resolve());
}

describe('the campaign’s characters (ADR 0093)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(window.trifold.joined.linkCharacter).mockImplementation(
      async (campaignId, pcId, characterId) => ({
        ...campaign(characterId ? [{ pcId, characterId }] : []),
        campaignId,
      }),
    );
  });
  afterEach(() => vi.useRealTimers());

  const start = (characters: Character[], sheets: JoinedSummary['sheets'] = []) => {
    useCharacterStore.setState({ characters, loaded: true });
    useJoinedStore.setState({ current: campaign(sheets), joined: [campaign(sheets)] });
  };

  it('sets a character in the campaign waiting, then brings it to a table that adds characters', async () => {
    start([pip()]);
    const c = conn();
    renderHook(() => useCampaignCharacters(c, 'Sam'));
    // Not at once: a link to a PC made straight after creating it lands first.
    expect(window.trifold.joined.linkCharacter).not.toHaveBeenCalled();
    await settle();
    expect(window.trifold.joined.linkCharacter).toHaveBeenCalledWith('c1', null, 'K1');
    expect(c.send).toHaveBeenCalledWith({
      type: 'sheetOffer',
      label: 'Sam',
      character: 'K1',
      offer: expect.objectContaining({ name: 'Pip' }),
    });
    expect(c.send).toHaveBeenCalledTimes(1);
  });

  it('leaves alone a character paired meanwhile, archived, or in another campaign', async () => {
    start([
      pip(),
      pip({ id: 'K2', archived: true }),
      pip({ id: 'K3', campaign: { campaignId: 'c9', name: 'Marsh' } }),
    ]);
    renderHook(() => useCampaignCharacters(conn(), 'Sam'));
    // New character paired K1 with a PC before the settle was over.
    act(() => useJoinedStore.setState({ current: campaign([{ pcId: 'p1', characterId: 'K1' }]) }));
    await settle();
    expect(window.trifold.joined.linkCharacter).not.toHaveBeenCalled();
  });

  it('waits offline, and asks an older table nothing by itself', async () => {
    start([pip()], [{ pcId: null, characterId: 'K1' }]);
    const offline = conn({ link: 'reconnecting' });
    const older = conn({ addsCharacters: false });
    renderHook(() => useCampaignCharacters(offline, 'Sam'));
    renderHook(() => useCampaignCharacters(older, 'Sam'));
    await settle();
    expect(offline.send).not.toHaveBeenCalled();
    expect(older.send).not.toHaveBeenCalled();
  });

  it('tells the table once of a character taken out while its PC is there (ADR 0093)', async () => {
    start([pip({ campaign: undefined })], [{ pcId: 'p1', characterId: 'K1', leaving: true }]);
    const c = conn();
    const { rerender } = renderHook(() => useCampaignCharacters(c, 'Sam'));
    expect(c.send).toHaveBeenCalledWith({ type: 'leave', creatureId: 'p1', character: 'K1' });
    rerender();
    await settle();
    expect(c.send).toHaveBeenCalledTimes(1);
    // Not set waiting again: it is out of the campaign.
    expect(window.trifold.joined.linkCharacter).not.toHaveBeenCalled();
  });

  it('brings a character again once it had its card and left (ADR 0093)', () => {
    start([pip()], [{ pcId: null, characterId: 'K1' }]);
    const c = conn();
    renderHook(() => useCampaignCharacters(c, 'Sam'));
    expect(c.send).toHaveBeenCalledTimes(1);
    act(() => useJoinedStore.setState({ current: campaign([{ pcId: 'p1', characterId: 'K1' }]) }));
    act(() => useJoinedStore.setState({ current: campaign([]) }));
    act(() => useJoinedStore.setState({ current: campaign([{ pcId: null, characterId: 'K1' }]) }));
    expect(c.send).toHaveBeenCalledTimes(2);
  });
});
