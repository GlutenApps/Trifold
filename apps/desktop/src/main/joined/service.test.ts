import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FoundTableSummary } from '@trifold/api';
import { LibraryStore } from '../library/LibraryStore';
import type { LibrarySession } from '../library/session';
import type { FoundTable } from '../table/mdns';
import { peekTable, type LanSocket } from './lanClient';
import { campaignRules, JoinedService } from './service';
import { JoinedStore } from './store';
import { testLogger } from '../test/support';

const logger = testLogger();

/** A socket that opens and, when told to, says what a table says first. */
function fakeOpen(reply: object | string | null, remote = '192.168.1.23') {
  const opened: Array<{ url: string; origin: string; sent: string[]; closed: boolean }> = [];
  const open = (url: string, origin: string): LanSocket => {
    const record = { url, origin, sent: [] as string[], closed: false };
    opened.push(record);
    let onClose = () => undefined as void;
    return {
      onOpen: (l) => void queueMicrotask(l),
      onMessage: (l) => {
        if (reply !== null) {
          queueMicrotask(() => l(typeof reply === 'string' ? reply : JSON.stringify(reply)));
        }
      },
      onClose: (l) => void (onClose = l),
      send: (text) => void record.sent.push(text),
      close: () => {
        record.closed = true;
        onClose();
      },
      remoteAddress: () => remote,
    };
  };
  return { open, opened };
}

describe('peekTable', () => {
  const endpoint = { host: '192.168.1.23', port: 8130 };

  it('learns the campaign from the table’s first message, sends nothing and hangs up', async () => {
    const { open, opened } = fakeOpen({
      type: 'campaign',
      campaignId: 'c1',
      campaignName: 'Greyford',
      now: 1,
      protocol: 1,
    });
    expect(await peekTable(endpoint, open)).toEqual({ campaignId: 'c1', campaignName: 'Greyford' });
    expect(opened[0]).toMatchObject({
      url: 'ws://192.168.1.23:8130/ws',
      origin: 'http://192.168.1.23:8130',
      sent: [],
      closed: true,
    });
  });

  it('says which side must update for a table on another protocol, with its version', async () => {
    const newer = fakeOpen({
      type: 'campaign',
      campaignId: 'c1',
      campaignName: 'Greyford',
      now: 1,
      protocol: 99,
      appVersion: '9.0.0',
    });
    expect(await peekTable(endpoint, newer.open)).toEqual({
      campaignId: 'c1',
      campaignName: 'Greyford',
      appVersion: '9.0.0',
      update: 'player',
    });
    const older = fakeOpen({
      type: 'campaign',
      campaignId: 'c1',
      campaignName: 'Greyford',
      now: 1,
    });
    expect(await peekTable(endpoint, older.open)).toMatchObject({ update: 'gm' });
  });

  it('is nothing when the answer is not a table’s, or nothing answers', async () => {
    expect(await peekTable(endpoint, fakeOpen('<html>').open)).toBeNull();
    expect(await peekTable(endpoint, fakeOpen({ type: 'campaign' }).open)).toBeNull();
    expect(await peekTable(endpoint, fakeOpen(null).open, 20)).toBeNull();
  });

  it('is nothing when a name resolved to an address outside the local network', async () => {
    const { open } = fakeOpen(
      { type: 'campaign', campaignId: 'c1', campaignName: 'x', now: 1, protocol: 1 },
      '203.0.113.5',
    );
    expect(await peekTable({ host: 'trifold.local', port: 80 }, open)).toBeNull();
  });
});

describe('JoinedService', () => {
  let root: string;
  let found: FoundTable[];
  let notify: () => void;
  const discovery = { start: vi.fn(), stop: vi.fn(), list: () => found };
  const seen: FoundTableSummary[][] = [];

  const table = (campaignId: string, campaignName: string, host = '192.168.1.23'): FoundTable => ({
    instance: `${campaignId}._trifold._tcp.local`,
    host: 'trifold.local',
    port: 8130,
    addresses: [host, 'fd00::23'],
    campaignId,
    campaignName,
    protocol: 1,
  });

  it('marks a table on another protocol, from what the search heard, with its version', async () => {
    const svc = await service();
    found = [{ ...table('c1', 'Greyford'), protocol: 99, appVersion: '9.0.0' }];
    expect(await svc.startSearch()).toEqual([
      {
        campaignId: 'c1',
        campaignName: 'Greyford',
        address: '192.168.1.23:8130',
        joined: false,
        appVersion: '9.0.0',
        update: 'player',
      },
    ]);
    svc.stopSearch();
  });

  async function service(enabled = true, reply: object | null = null) {
    const session = { store: await LibraryStore.open(root) } as unknown as LibrarySession;
    return new JoinedService({
      session,
      logger,
      enabled,
      onTables: (tables) => seen.push(tables),
      discovery: (onChange) => {
        notify = () => onChange(found);
        return discovery;
      },
      open: fakeOpen(reply).open,
    });
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'trifold-joined-service-'));
    found = [];
    seen.length = 0;
    discovery.start.mockClear();
    discovery.stop.mockClear();
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('searches only between start and stop, and lists one row per campaign', async () => {
    const joined = await service();
    expect(discovery.start).not.toHaveBeenCalled();
    found = [table('c1', 'Greyford'), table('c1', 'Greyford', '10.0.0.9'), table('c2', 'Ash')];
    expect(await joined.startSearch()).toEqual([
      { campaignId: 'c1', campaignName: 'Greyford', address: '192.168.1.23:8130', joined: false },
      { campaignId: 'c2', campaignName: 'Ash', address: '192.168.1.23:8130', joined: false },
    ]);
    await joined.startSearch();
    expect(discovery.start).toHaveBeenCalledOnce();

    found = [table('c2', 'Ash')];
    notify();
    expect(seen.at(-1)?.map((t) => t.campaignId)).toEqual(['c2']);

    joined.stopSearch();
    joined.stopSearch();
    expect(discovery.stop).toHaveBeenCalledOnce();
  });

  it('joins a found table, keeps the token out of what the renderer sees, and marks it joined', async () => {
    const joined = await service();
    found = [table('c1', 'Greyford')];
    await joined.startSearch();
    const summary = await joined.join({
      campaignId: 'c1',
      campaignName: 'Greyford',
      displayName: 'Sam',
      address: '192.168.1.23:8130',
    });
    expect(summary).toEqual({
      campaignId: 'c1',
      campaignName: 'Greyford',
      displayName: 'Sam',
      sheets: [],
      joinedAt: expect.any(String),
      lastLiveAt: null,
      openedAt: null,
      claimed: false,
    });
    expect(seen.at(-1)).toEqual([expect.objectContaining({ campaignId: 'c1', joined: true })]);
    expect(await joined.list()).toEqual([summary]);
    const file = JSON.parse(await readFile(join(root, 'joined', 'c1', 'joined.json'), 'utf8'));
    expect(file.addresses).toEqual(['192.168.1.23:8130']);

    await joined.leave('c1');
    expect(await joined.list()).toEqual([]);
    expect(seen.at(-1)).toEqual([expect.objectContaining({ campaignId: 'c1', joined: false })]);
  });

  it('links a character to a joined campaign and unlinks it (ADR 0069)', async () => {
    const joined = await service();
    found = [table('c1', 'Greyford')];
    await joined.startSearch();
    await joined.join({
      campaignId: 'c1',
      campaignName: 'Greyford',
      displayName: 'Sam',
      address: '192.168.1.23:8130',
    });
    expect((await joined.linkCharacter('c1', 'p1', 'K1')).sheets).toEqual([
      { pcId: 'p1', characterId: 'K1' },
    ]);
    const file = JSON.parse(await readFile(join(root, 'joined', 'c1', 'joined.json'), 'utf8'));
    expect(file.sheets).toEqual([{ pcId: 'p1', characterId: 'K1', synced: null }]);
    expect((await joined.list())[0]?.sheets).toEqual([{ pcId: 'p1', characterId: 'K1' }]);
    // One pairing per character: paired with another PC, it leaves the first.
    expect((await joined.linkCharacter('c1', 'p2', 'K1')).sheets).toEqual([
      { pcId: 'p2', characterId: 'K1' },
    ]);
    expect((await joined.linkCharacter('c1', 'p2', null)).sheets).toEqual([]);
    await expect(joined.linkCharacter('nope', null, 'K1')).rejects.toThrow('not joined');
  });

  it('archives a joined campaign in this Library and brings it back (DESIGN.md §6.3)', async () => {
    const joined = await service();
    found = [table('c1', 'Greyford')];
    await joined.startSearch();
    await joined.join({
      campaignId: 'c1',
      campaignName: 'Greyford',
      displayName: 'Sam',
      address: '192.168.1.23:8130',
    });
    expect((await joined.setArchived('c1', true)).archived).toBe(true);
    const file = JSON.parse(await readFile(join(root, 'joined', 'c1', 'joined.json'), 'utf8'));
    expect(file.archived).toBe(true);
    expect((await joined.list())[0]?.archived).toBe(true);
    const back = await joined.setArchived('c1', false);
    expect(back).not.toHaveProperty('archived');
    await expect(joined.setArchived('nope', true)).rejects.toThrow('not joined');
  });

  it('keeps a character paired in one joined campaign, the latest opened winning (ADR 0091)', async () => {
    const joined = await service();
    const store = new JoinedStore(await LibraryStore.open(root));
    for (const [id, name] of [
      ['c1', 'Greyford'],
      ['c2', 'Marsh'],
    ] as const) {
      await store.join({ campaignId: id, campaignName: name, displayName: 'Sam' });
    }
    // Two files that disagree, as two links from before pairings could: c2 was opened last.
    await store.changeSheets('c1', () => [{ pcId: null, characterId: 'K1', synced: null }]);
    await store.changeSheets('c2', () => [{ pcId: null, characterId: 'K1', synced: null }]);
    await store.opened('c1', new Date('2026-12-01T00:00:00Z'));
    await store.opened('c2', new Date('2026-12-02T00:00:00Z'));
    expect(await joined.pairedCampaigns()).toEqual(
      new Map([['K1', { campaignId: 'c2', name: 'Marsh' }]]),
    );
    expect((await store.get('c1'))?.sheets).toEqual([]);
    // Pairing it in c1 takes it out of c2.
    await joined.linkCharacter('c1', 'p1', 'K1');
    expect((await store.get('c2'))?.sheets).toEqual([]);
    expect(await joined.pairedCampaigns()).toEqual(
      new Map([['K1', { campaignId: 'c1', name: 'Greyford' }]]),
    );
  });

  it('refuses to join at an address that is not on the local network', async () => {
    const joined = await service();
    await expect(
      joined.join({ campaignId: 'c1', campaignName: 'x', displayName: '', address: '8.8.8.8:80' }),
    ).rejects.toThrow(/local network/);
    expect(await joined.list()).toEqual([]);
  });

  it('asks a typed address which campaign it is', async () => {
    const joined = await service(true, {
      type: 'campaign',
      campaignId: 'c9',
      campaignName: 'Typed',
      now: 1,
      protocol: 1,
    });
    expect(await joined.peek('http://192.168.1.23:8130/')).toEqual({
      ok: true,
      table: {
        campaignId: 'c9',
        campaignName: 'Typed',
        address: '192.168.1.23:8130',
        joined: false,
      },
    });
    expect(await joined.peek('example.com')).toEqual({ ok: false, reason: 'address' });
    expect(await (await service(true, null)).peek('10.0.0.1:1')).toEqual({
      ok: false,
      reason: 'noAnswer',
    });
  }, 15_000);

  it('uses the network for nothing while player mode is off', async () => {
    const reply = { type: 'campaign', campaignId: 'c1', campaignName: 'x', now: 1, protocol: 1 };
    const sockets = fakeOpen(reply);
    const session = { store: await LibraryStore.open(root) } as unknown as LibrarySession;
    const joined = new JoinedService({
      session,
      logger,
      enabled: false,
      onTables: () => undefined,
      discovery: () => discovery,
      open: sockets.open,
    });
    found = [table('c1', 'Greyford')];
    expect(await joined.startSearch()).toEqual([]);
    expect(await joined.peek('192.168.1.23:8130')).toEqual({ ok: false, reason: 'noAnswer' });
    expect(discovery.start).not.toHaveBeenCalled();
    expect(sockets.opened).toEqual([]);
  });
});

describe('a campaign’s rules from a table or pack (ADR 0086)', () => {
  it('keeps what parses and leaves out the rest', () => {
    const characterContent = { mode: 'sharedOnly', books: [], letPlayersAsk: false };
    expect(
      campaignRules({ preferredEdition: '2014', allowLegacy: false, characterContent }),
    ).toEqual({ preferredEdition: '2014', allowLegacy: false, characterContent });
    expect(
      campaignRules({
        preferredEdition: '5e',
        allowLegacy: 'yes',
        characterContent: { mode: 'all' },
      }),
    ).toEqual({});
    expect(campaignRules(undefined)).toEqual({});
    expect(campaignRules('rules')).toEqual({});
  });
});
