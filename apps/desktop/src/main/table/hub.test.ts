import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type {
  SheetOffer,
  TableIntentEvent,
  TableSheetEvent,
  TableLeftEvent,
  TableSheetShareEvent,
  TablePictureEvent,
  TableStatus,
  TableTokenEvent,
} from '@trifold/api';
import { parseCompendiumXml } from '@trifold/importers';
import { CHARACTER_SCHEMA_VERSION, MESSAGE_ATTACHMENT_KINDS } from '@trifold/schema';
import {
  tableUrl,
  type ClientMessage,
  type ServerMessage,
  type SyncValues,
  type TableSnapshot,
  type TableSummonEvent,
  type TableToken,
  messagePicturePath,
  messagesBytes,
  TALK_RECORD_BYTES,
  TALK_SEND_BYTES,
} from '@trifold/rules';
import type { AppConfigStore } from '../appConfig';
import type { IconResources } from '../icons';
import { LibraryStore } from '../library/LibraryStore';
import type { LibrarySession } from '../library/session';
import { sampleXml, testLogger } from '../test/support';
import type { Client } from './client';
import { BEHIND_BYTES, MAX_SEND_BYTES, TableHub, tooLargeToSend } from './hub';
import { TalkService } from '../messages/service';
import type { TalkChange } from '../messages/conversations';
import { SHEET_TOO_NEW } from './sheets';
import { lanAddresses, type LanAddress } from './listen';

/**
 * The table server as a phone meets it (ADR 0043): a real hub listening on this machine's own
 * private address (it answers no other kind, loopback included), a Library in a temp folder, and
 * phones that are plain WebSocket clients. What the hub hands the console (intents, token events,
 * summons, its status) is collected here.
 *
 * A machine with no private IPv4 address cannot run these; they are skipped there, never in CI.
 */

const LAN: LanAddress | undefined = lanAddresses().find((a) => a.family === 'IPv4');
if (!LAN && process.env['CI']) throw new Error('no private IPv4 address to test the table on');
const HOST = LAN?.host ?? '';
const CAMPAIGN = 'c1';
const logger = testLogger();

const stats = {
  inFight: false,
  needsInitiative: false,
  editable: { hp: true, maxHp: true, ac: true, conditions: false },
};

const token = (id: string, x: number, extra: Partial<TableToken> = {}): TableToken => ({
  id,
  kind: 'pc',
  x,
  y: 0,
  footprint: 1,
  label: id,
  role: 'ally',
  hidden: false,
  dead: false,
  ...extra,
});

/** A 100 × 10 map with no fog, two PCs on it and six creatures on the summon list. */
function snapshot(): TableSnapshot {
  return {
    campaignId: CAMPAIGN,
    campaignName: 'The Lantern at Greyford',
    scene: {
      id: 's1',
      title: 'Bridge',
      width: 100,
      height: 10,
      backdrop: 'dark',
      hasImage: false,
      grid: { cellPx: 10, offsetX: 0, offsetY: 0, color: '#000', opacity: 0.3, visible: true },
      fog: null,
      imageKey: 'k1',
      tokenStyle: 'engraved',
      tokens: [
        token('t-brannoc', 1, { creature: { kind: 'pc', id: 'brannoc' } }),
        token('t-wren', 3, { creature: { kind: 'pc', id: 'wren' } }),
      ],
    },
    creatures: [
      {
        kind: 'pc',
        id: 'brannoc',
        name: 'Brannoc Hale',
        claimable: true,
        ...stats,
        hp: { current: 20, max: 24, temp: 0 },
        ac: 16,
        conditions: [],
      },
      {
        kind: 'pc',
        id: 'wren',
        name: 'Wren Ashby',
        claimable: true,
        ...stats,
        hp: { current: 12, max: 12, temp: 0 },
        ac: 13,
        conditions: [],
      },
    ],
    summonOptions: ['wolf', 'boar', 'ape', 'cat', 'owl', 'rat'].map((key) => ({
      key,
      name: key[0]!.toUpperCase() + key.slice(1),
      type: 'beast',
      ac: 12,
      hp: 5,
    })),
  } as TableSnapshot;
}

/** A port nothing listens on, asked of the system. */
function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const probe = createServer();
    probe.once('error', fail);
    probe.listen(0, HOST, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => done(port));
    });
  });
}

/** Waits until `check` stops throwing, as the hub answers over a socket. */
async function until<T>(check: () => T | Promise<T>, ms = 3000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    try {
      return await check();
    } catch (err) {
      if (Date.now() > end) throw err;
      await new Promise((r) => setTimeout(r, 10));
    }
  }
}

type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

/** A phone's page: what it sends, and everything the table sent it, in order. */
class Phone {
  readonly got: ServerMessage[] = [];
  private taken = 0;
  deviceToken: string | null = null;

  private constructor(private readonly socket: WebSocket) {
    // Listening before the socket opens: the table greets a page as soon as it connects.
    socket.on('message', (data) => {
      const msg = JSON.parse(String(data)) as ServerMessage;
      if (msg.type === 'token') this.deviceToken = msg.token;
      this.got.push(msg);
    });
  }

  static async open(port: number, origin = tableUrl(HOST, port)): Promise<Phone> {
    const socket = new WebSocket(`ws://${HOST}:${port}/ws`, { origin });
    const phone = new Phone(socket);
    await new Promise<void>((done, fail) => {
      socket.once('open', () => done());
      socket.once('error', fail);
    });
    return phone;
  }

  send(msg: ClientMessage): void {
    this.socket.send(JSON.stringify(msg));
  }

  sendRaw(text: string): void {
    this.socket.send(text);
  }

  /** The next message of a type that has not been taken yet; earlier ones are passed over. */
  take<T extends ServerMessage['type']>(
    type: T,
    where: (m: Of<T>) => boolean = () => true,
  ): Promise<Of<T>> {
    return until(() => {
      const at = this.got.findIndex(
        (m, i) => i >= this.taken && m.type === type && where(m as Of<T>),
      );
      if (at < 0) {
        const seen = this.got.slice(this.taken).map((m) => JSON.stringify(m).slice(0, 120));
        throw new Error(`no "${type}" message; since the last one taken: ${seen.join(' | ')}`);
      }
      this.taken = at + 1;
      return this.got[at] as Of<T>;
    });
  }

  /** Says hello, then picks a character and waits until the table says it is theirs. */
  async join(
    creatureId: string,
    label: string,
    hello: { app?: string; accepts?: string[] } = {},
  ): Promise<void> {
    this.send({ type: 'hello', ...hello });
    await this.take('state');
    this.send({ type: 'claim', creatureKind: 'pc', creatureId, label });
    await this.take('token');
    await this.take('state', (s) => s.mine.some((c) => c.id === creatureId));
  }

  close(): Promise<void> {
    return new Promise((done) => {
      if (this.socket.readyState === WebSocket.CLOSED) return done();
      this.socket.once('close', () => done());
      this.socket.close();
    });
  }
}

/** One HTTP request to the table, with any method, path and Host. */
function http(
  port: number,
  path: string,
  options: { method?: string; host?: string; bearer?: string } = {},
): Promise<{ status: number; body: Buffer; headers: Record<string, unknown> }> {
  return new Promise((done, fail) => {
    const req = request(
      {
        host: HOST,
        port,
        path,
        method: options.method ?? 'GET',
        headers: {
          Host: options.host ?? `${HOST}:${port}`,
          ...(options.bearer ? { Authorization: `Bearer ${options.bearer}` } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () =>
          done({ status: res.statusCode ?? 0, body: Buffer.concat(chunks), headers: res.headers }),
        );
      },
    );
    req.once('error', fail);
    req.end();
  });
}

let root: string;
let hub: TableHub;
let port: number;
let phones: Phone[];
let intents: TableIntentEvent[];
let tokens: TableTokenEvent[];
let summons: TableSummonEvent[];
let sheets: TableSheetEvent[];
let shares: TableSheetShareEvent[];
let pictures: TablePictureEvent[];
let lefts: TableLeftEvent[];
let status: TableStatus;
let talk: TalkService;
let talked: TalkChange[];

const phone = async (origin?: string): Promise<Phone> => {
  const p = await Phone.open(port, origin);
  phones.push(p);
  await p.take('campaign');
  return p;
};
const held = (): string[] => status.devices.flatMap((d) => d.claims.map((c) => c.id));
const homebrewAsks = () => status.homebrewOffers ?? [];
const previewEnds = (): string[] =>
  tokens.flatMap((t) => (t.kind === 'previewEnd' ? [t.tokenId] : []));

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'trifold-hub-'));
  const store = await LibraryStore.open(root);
  port = await freePort();
  phones = [];
  intents = [];
  tokens = [];
  summons = [];
  sheets = [];
  shares = [];
  pictures = [];
  lefts = [];
  talked = [];
  await mkdir(join(root, 'web'));
  const campaigns = {
    campaignDir: async (id: string, ...rest: string[]) => ['campaigns', id, ...rest].join('/'),
  };
  talk = new TalkService(
    { requireStore: () => store, requireCampaigns: () => campaigns } as unknown as LibrarySession,
    logger,
  );
  talk.listen((_id, change) => talked.push(change));
  await writeFile(join(root, 'web', 'index.html'), '<!doctype html><title>Table</title>');
  hub = new TableHub({
    config: {
      get: () => ({ tableServerPort: null }),
      update: async () => undefined,
    } as unknown as AppConfigStore,
    session: { store, campaigns } as unknown as LibrarySession,
    logger,
    icons: {} as IconResources,
    webDir: join(root, 'web'),
    appVersion: '0.0.0-test',
    onStatus: (s) => (status = s),
    onIntent: (e) => intents.push(e),
    onToken: (e) => tokens.push(e),
    onSummon: (e) => summons.push(e),
    onSheet: (e) => sheets.push(e),
    onSheetShare: (e) => shares.push(e),
    onPicture: (e) => pictures.push(e),
    pictureMs: 300,
    onLeft: (e) => lefts.push(e),
    talk,
    addresses: () => [LAN!],
    mdns: null,
    ports: [port],
  });
  status = await hub.start(CAMPAIGN);
  expect(status.state).toBe('on');
  hub.push(snapshot());
});

afterEach(async () => {
  await Promise.all(phones.map((p) => p.close()));
  await hub.stop();
  // A save the test did not wait for (a sheet notice, players.json) can land while the folder
  // goes, which Windows reports as ENOTEMPTY: try again, as the other main tests do.
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe.skipIf(!LAN)('joining the table', () => {
  it('greets a page with the campaign, and gives a first claim its device token', async () => {
    const sam = await phone();
    expect(sam.got[0]).toMatchObject({
      type: 'campaign',
      campaignId: CAMPAIGN,
      campaignName: 'The Lantern at Greyford',
      appVersion: '0.0.0-test',
    });
    await sam.join('brannoc', "Sam's phone");
    expect(sam.deviceToken).toBeTruthy();
    // The claim is in the campaign's players file; the token itself is not.
    const disk = await readFile(join(root, 'campaigns', CAMPAIGN, 'players.json'), 'utf8');
    expect(disk).toContain('brannoc');
    expect(disk).not.toContain(sam.deviceToken!);
    await until(() => expect(held()).toEqual(['brannoc']));
  });

  it('knows a device again by its token on a new page', async () => {
    const sam = await phone();
    await sam.join('brannoc', "Sam's phone");
    await sam.close();
    const again = await phone();
    again.send({ type: 'hello', token: sam.deviceToken! });
    const state = await again.take('state');
    expect(state.mine.map((c) => c.id)).toEqual(['brannoc']);
  });

  it('answers a message it cannot read with an error, and carries on', async () => {
    const sam = await phone();
    sam.sendRaw('{not json');
    expect((await sam.take('error')).message).toBe('bad message');
    sam.sendRaw(JSON.stringify({ type: 'claim', creatureKind: 'dragon', creatureId: 'x' }));
    expect((await sam.take('error')).message).toBe('bad message');
    sam.sendRaw(JSON.stringify({ type: 'nothing-known' }));
    expect((await sam.take('error')).message).toBe('bad message');
    await sam.join('wren', 'Sam');
  });

  it('refuses a creature the table does not offer', async () => {
    const sam = await phone();
    sam.send({ type: 'hello' });
    sam.send({ type: 'claim', creatureKind: 'pc', creatureId: 'nobody' });
    expect((await sam.take('error')).message).toContain('can’t be picked');
  });

  it('in approval mode gives a free character at once, and asks the GM for one that is held', async () => {
    await hub.setReclaimMode('approval');
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    alex.send({ type: 'hello' });
    alex.send({ type: 'claim', creatureKind: 'pc', creatureId: 'brannoc', label: 'Alex' });
    expect((await alex.take('waiting')).creatureName).toBe('Brannoc Hale');
    const ask = await until(() => {
      expect(status.approvals).toHaveLength(1);
      return status.approvals[0]!;
    });
    expect(ask).toMatchObject({ label: 'Alex', creatureName: 'Brannoc Hale', takeover: true });
    await hub.answer(ask.requestId, false);
    expect((await alex.take('error')).message).toBe('The GM kept Brannoc Hale where it is.');
    expect(status.approvals).toHaveLength(0);
    expect(status.devices.map((d) => d.label)).toContain('Sam');
    expect(held()).toEqual(['brannoc']);
  });
});

describe.skipIf(!LAN)('a player’s change', () => {
  it('reaches the console from the device that holds the character, and from no other', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    alex.send({
      type: 'intent',
      creatureKind: 'pc',
      creatureId: 'brannoc',
      intent: { kind: 'hp', delta: -5 },
    });
    expect((await alex.take('error')).message).toContain('isn’t yours');
    expect(intents).toEqual([]);
    sam.send({
      type: 'intent',
      creatureKind: 'pc',
      creatureId: 'brannoc',
      intent: { kind: 'hp', delta: -5 },
    });
    await until(() => expect(intents).toHaveLength(1));
    expect(intents[0]).toMatchObject({
      deviceLabel: 'Sam',
      creatureKind: 'pc',
      creatureId: 'brannoc',
      intent: { kind: 'hp', delta: -5 },
    });
  });

  it('names a Table roll for the character it was rolled as, when the device holds it', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    // A second character on the same device (ADR 0091).
    sam.send({ type: 'claim', creatureKind: 'pc', creatureId: 'wren', label: 'Sam' });
    await sam.take('state', (s) => s.mine.length === 2);
    sam.send({ type: 'roll', expression: '1d20', as: { creatureKind: 'pc', creatureId: 'wren' } });
    expect((await sam.take('rolled')).roll.by).toBe('Wren Ashby');
    // Without `as` (an older player), the device's first PC.
    sam.send({ type: 'roll', expression: '1d20' });
    expect((await sam.take('rolled')).roll.by).toBe('Brannoc Hale');
    // Not one it holds: the first PC again, never someone else's name.
    sam.send({ type: 'roll', expression: '1d20', as: { creatureKind: 'npc', creatureId: 'x' } });
    expect((await sam.take('rolled')).roll.by).toBe('Brannoc Hale');
  });

  it('turns away a device rolling far faster than anyone rolls', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    for (let i = 0; i < 10; i += 1) sam.send({ type: 'roll', expression: '1d20' });
    for (let i = 0; i < 10; i += 1) await sam.take('rolled');
    sam.send({ type: 'roll', expression: '1d20' });
    expect((await sam.take('error')).message).toBe(
      'That is a lot of rolls at once. Wait a moment and roll again.',
    );
  });

  it('sends a Table roll to every device holding a creature, or only the roller’s while the GM keeps rolls apart', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    sam.send({ type: 'roll', expression: '1d20' });
    expect((await sam.take('rolled')).mine).toBe(true);
    const heard = await alex.take('rolled');
    expect(heard.roll.by).toBe('Brannoc Hale');
    expect(heard.mine).toBe(false);
    // Players see each other's rolls, off (ADR 0099): saved, and said in each device's view.
    status = await hub.setRollsShared(false);
    expect(status.rollsShared).toBe(false);
    await alex.take('state', (s) => s.rollsPrivate === true);
    const saved = JSON.parse(
      await readFile(join(root, 'campaigns', CAMPAIGN, 'players.json'), 'utf8'),
    ) as { rollsShared: boolean };
    expect(saved.rollsShared).toBe(false);
    sam.send({ type: 'roll', expression: '1d4' });
    expect((await sam.take('rolled')).roll.expression).toBe('1d4');
    alex.send({ type: 'roll', expression: '1d6' });
    expect((await alex.take('rolled')).roll.expression).toBe('1d6');
    // Alex heard Sam's first roll and their own, never Sam's 1d4.
    const alexHeard = alex.got.flatMap((m) => (m.type === 'rolled' ? [m.roll.expression] : []));
    expect(alexHeard).toEqual(['1d20', '1d6']);
    expect(sam.got.flatMap((m) => (m.type === 'rolled' ? [m.roll.expression] : []))).toEqual([
      '1d20',
      '1d4',
    ]);
  });

  it('is refused when the card does not allow it, or the number is out of range', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    const send = (intent: Extract<ClientMessage, { type: 'intent' }>['intent']) =>
      sam.send({ type: 'intent', creatureKind: 'pc', creatureId: 'brannoc', intent });
    send({ kind: 'addCondition', name: 'Prone' });
    expect((await sam.take('error')).message).toBe('Conditions can’t be changed here.');
    send({ kind: 'ac', value: 99 });
    expect((await sam.take('error')).message).toBe('AC must be 0 to 40.');
    expect(intents).toEqual([]);
  });
});

describe.skipIf(!LAN)('moving a token', () => {
  const drag = async (who: Phone, tokenId: string): Promise<void> => {
    who.send({ type: 'grab', tokenId });
    await who.take('grabbed');
    who.send({ type: 'preview', tokenId, x: 2, y: 0, from: { x: 1, y: 0 } });
    await until(() => expect(tokens.some((t) => t.kind === 'preview')).toBe(true));
  };

  it('lets only its holder drag it, shows the console the drag, and lands on a whole cell', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    alex.send({ type: 'grab', tokenId: 't-brannoc' });
    expect((await alex.take('dragEnded')).reason).toBe('That token isn’t yours.');
    await drag(sam, 't-brannoc');
    expect(tokens[0]).toMatchObject({ kind: 'preview', tokenId: 't-brannoc', deviceLabel: 'Sam' });
    sam.send({ type: 'drop', tokenId: 't-brannoc', x: 4.4, y: 0.2, from: { x: 1, y: 0 } });
    await until(() =>
      expect(tokens).toContainEqual({
        kind: 'move',
        tokenId: 't-brannoc',
        x: 4,
        y: 0,
        deviceLabel: 'Sam',
      }),
    );
  });

  it('refuses a drop off the map or from where the token no longer is', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send({ type: 'drop', tokenId: 't-brannoc', x: 500, y: 0, from: { x: 1, y: 0 } });
    expect((await sam.take('dragEnded')).reason).toBe('That spot is not on the map.');
    sam.send({ type: 'drop', tokenId: 't-brannoc', x: 2, y: 0, from: { x: 9, y: 0 } });
    expect((await sam.take('dragEnded')).reason).toBe('It moved while you were dragging it.');
    expect(tokens.some((t) => t.kind === 'move')).toBe(false);
  });

  it('refuses a drag while the GM has movement locked', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send({ type: 'grab', tokenId: 't-brannoc' });
    await sam.take('grabbed');
    // A drag already going on stops with the lock, and no new one starts.
    await hub.setMovementLock('all', true);
    expect((await sam.take('dragEnded')).reason).toBe('Movement locked by the GM.');
    expect(previewEnds()).toEqual(['t-brannoc']);
    sam.send({ type: 'grab', tokenId: 't-brannoc' });
    expect((await sam.take('dragEnded')).reason).toBe('Movement locked by the GM.');
  });

  it('ends the drag on the console when the GM grabs the token', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await drag(sam, 't-brannoc');
    hub.dmGrab('t-brannoc');
    expect((await sam.take('dragEnded')).reason).toBe('The GM moved t-brannoc.');
    expect(previewEnds()).toEqual(['t-brannoc']);
  });

  // Each way a device loses its drag tells the console, so no move ghost stays on the map.
  it('ends the drag on the console when the GM releases the character', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await drag(sam, 't-brannoc');
    await hub.release({ kind: 'pc', id: 'brannoc' });
    expect(previewEnds()).toEqual(['t-brannoc']);
  });

  it('ends every drag on the console when the GM releases all', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    await drag(sam, 't-brannoc');
    alex.send({ type: 'grab', tokenId: 't-wren' });
    await alex.take('grabbed');
    await hub.release('all');
    expect(previewEnds().sort()).toEqual(['t-brannoc', 't-wren']);
    expect(held()).toEqual([]);
  });

  it('ends the drag on the console when the player lets the character go', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await drag(sam, 't-brannoc');
    sam.send({ type: 'releaseOne', creatureKind: 'pc', creatureId: 'brannoc' });
    await until(() => expect(previewEnds()).toEqual(['t-brannoc']));
    await sam.take('state', (s) => s.mine.length === 0);
  });

  it('ends the drag on the console when the device’s last page closes', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await drag(sam, 't-brannoc');
    await sam.close();
    await until(() => expect(previewEnds()).toEqual(['t-brannoc']));
  });

  it('ends the drag on the console when another device takes the character over', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await drag(sam, 't-brannoc');
    await hub.setReclaimMode('approval');
    alex.send({ type: 'hello' });
    alex.send({ type: 'claim', creatureKind: 'pc', creatureId: 'brannoc', label: 'Alex' });
    await alex.take('waiting');
    const ask = await until(() => {
      expect(status.approvals).toHaveLength(1);
      return status.approvals[0]!;
    });
    expect(ask.takeover).toBe(true);
    await hub.answer(ask.requestId, true);
    await alex.take('state', (s) => s.mine.some((c) => c.id === 'brannoc'));
    expect(previewEnds()).toEqual(['t-brannoc']);
    expect((await sam.take('error')).message).toBe('Brannoc Hale was picked up on another device.');
  });
});

describe.skipIf(!LAN)('summoning', () => {
  const ask = (who: Phone, optionKey: string, count = 1): void =>
    who.send({
      type: 'summon',
      ownerKind: 'pc',
      ownerId: 'brannoc',
      optionKey,
      count,
      initiative: 'shared',
      concentration: false,
      persistent: false,
    });

  it('hands a checked summon to the console, and refuses one that is not on the GM’s list', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    ask(sam, 'dragon');
    expect((await sam.take('error')).message).toBe('That creature isn’t on the GM’s summon list.');
    ask(sam, 'wolf', 2);
    await until(() => expect(summons).toHaveLength(1));
    expect(summons[0]).toMatchObject({
      kind: 'spawn',
      deviceLabel: 'Sam',
      optionKey: 'wolf',
      count: 2,
    });
  });

  it('refuses a summon for a character the device does not hold, and all of them when off', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    ask(alex, 'wolf');
    expect((await alex.take('error')).message).toBe('That character isn’t yours on this device.');
    await hub.setSummoning({ mode: 'off', cap: 8 });
    ask(sam, 'wolf');
    expect((await sam.take('error')).message).toBe('The GM has turned summoning off.');
    expect(summons).toEqual([]);
  });

  it('in approval mode asks the GM once for a repeated ask, and caps what one device has waiting', async () => {
    await hub.setSummoning({ mode: 'approval', cap: 8 });
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    ask(sam, 'wolf', 1);
    await sam.take('error', (e) => e.message.startsWith('Asked the GM to summon Wolf'));
    // The same creature again corrects the first ask; it does not stack.
    ask(sam, 'wolf', 3);
    await sam.take('error', (e) => e.message.startsWith('Asked the GM to summon Wolf'));
    expect(status.approvals).toHaveLength(1);
    expect(status.approvals[0]?.summon?.count).toBe(3);
    for (const key of ['boar', 'ape', 'cat', 'owl']) {
      ask(sam, key);
      await sam.take('error', (e) => e.message.startsWith('Asked the GM'));
    }
    expect(status.approvals).toHaveLength(5);
    ask(sam, 'rat');
    expect((await sam.take('error')).message).toBe(
      'The GM hasn’t answered your earlier summons yet.',
    );
    expect(status.approvals).toHaveLength(5);
    expect(summons).toEqual([]);
  });

  it('keeps a summon waiting for the GM when the same phone cancels a claim', async () => {
    await hub.setSummoning({ mode: 'approval', cap: 8 });
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    ask(sam, 'wolf');
    await sam.take('error', (e) => e.message.startsWith('Asked the GM'));
    sam.send({ type: 'cancel' });
    sam.send({ type: 'hello', token: sam.deviceToken! });
    await sam.take('state');
    expect(status.approvals.map((a) => a.summon?.count)).toEqual([1]);
    await hub.answer(status.approvals[0]!.requestId, true);
    await until(() => expect(summons).toHaveLength(1));
    expect(status.approvals).toEqual([]);
  });
});

describe.skipIf(!LAN)('what the server answers over HTTP', () => {
  it('refuses a request under another host name', async () => {
    expect((await http(port, '/', { host: 'example.com' })).status).toBe(403);
  });

  it('takes only GET and HEAD', async () => {
    expect((await http(port, '/', { method: 'POST' })).status).toBe(405);
  });

  it('answers a malformed address with 400, and stays up', async () => {
    expect((await http(port, '/%')).status).toBe(400);
    expect((await http(port, '/map/s1/k1.jpg')).status).toBe(404);
  });

  it('serves the map picture only under the scene and key it was given for', async () => {
    hub.setMapImage('s1', 'k1', new Uint8Array([1, 2, 3]));
    const map = await http(port, '/map/s1/k1.jpg');
    expect(map.status).toBe(200);
    expect([...map.body]).toEqual([1, 2, 3]);
    expect((await http(port, '/map/s1/other.jpg')).status).toBe(404);
  });

  it('gives the shared records only to a device that proves its token', async () => {
    expect((await http(port, '/shared')).status).toBe(403);
    expect((await http(port, '/shared', { bearer: 'not-a-token' })).status).toBe(403);
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    const shared = await http(port, '/shared', { bearer: sam.deviceToken! });
    expect(shared.status).toBe(200);
    expect(JSON.parse(shared.body.toString('utf8'))).toEqual({ hash: '', records: [] });
    expect(shared.headers['cache-control']).toBe('no-store');
  });

  it('serves the player page with its content policy, and nothing outside its folder', async () => {
    const page = await http(port, '/');
    expect(page.status).toBe(200);
    expect(page.body.toString('utf8')).toContain('<title>Table</title>');
    expect(page.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect(String(page.headers['content-security-policy'])).toContain(
      `connect-src 'self' ws://${HOST}:${port}`,
    );
    expect((await http(port, '/index.html', { method: 'HEAD' })).body).toHaveLength(0);
    expect((await http(port, '/missing.js')).status).toBe(404);
    // The Library is beside the page's folder; no address reaches it.
    expect((await http(port, '/..%2Flibrary.json')).status).toBe(404);
    expect((await http(port, '/%2e%2e/library.json')).status).toBe(404);
  });

  it('serves a portrait or a token picture only for what is on the table', async () => {
    expect((await http(port, '/c/pc/nobody/portrait')).status).toBe(404);
    expect((await http(port, '/c/pc/brannoc/portrait')).status).toBe(404);
    expect((await http(port, '/t/t-brannoc/art')).status).toBe(404);
    expect((await http(port, '/screen/s1/image')).status).toBe(404);
  });

  it('refuses a socket from a page on another origin', async () => {
    await expect(Phone.open(port, 'http://example.com')).rejects.toThrow(/403/);
  });
});

describe.skipIf(!LAN)('a player’s sheet', () => {
  const offer = (ac: number): SheetOffer => ({
    name: 'Brannoc Hale',
    numbers: {
      classText: 'Fighter 3',
      level: 3,
      maxHp: 28,
      ac,
      initiativeBonus: 2,
      speed: 30,
      passives: { perception: 13, insight: 11, investigation: 10 },
      saves: { str: 5 },
    },
  });

  /** The card's values for Brannoc as the console sends them, with `ac` and HP 20/28. */
  const values = (ac: number): SyncValues => ({
    ...offer(ac),
    status: { currentHp: 20, tempHp: 0, conditions: [] },
  });
  /** The table with Brannoc's card at `ac`, as the console pushes it. */
  const cardAt = (ac: number) => {
    const s = snapshot();
    hub.push({
      ...s,
      creatures: s.creatures.map((c) => (c.id === 'brannoc' ? { ...c, card: values(ac) } : c)),
    });
  };
  const notices = () => status.sheetNotices ?? [];

  it('writes what only the sheet changed and tells the GM; the same values again change nothing', async () => {
    cardAt(16);
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    const base = { sheet: values(16), card: values(16) };
    alex.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(17), base });
    expect((await alex.take('error')).message).toBe('That character isn’t yours on this device.');
    sam.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(17), base });
    await until(() => expect(sheets).toHaveLength(1));
    expect(sheets[0]).toEqual({
      deviceLabel: 'Sam',
      pcId: 'brannoc',
      offer: offer(17),
      // The console writes only these, onto the card as it is then (audit 2026-12-13).
      fields: ['ac'],
      seen: values(16),
    });
    await until(() => expect(notices()).toHaveLength(1));
    expect(notices()[0]).toMatchObject({
      from: 'Sam',
      pcId: 'brannoc',
      name: 'Brannoc Hale',
      changes: ['AC 16 → 17'],
      conflicts: [],
    });
    // Nothing to answer: a Trifold that sends what it last saw needs no answer.
    expect(sam.got.some((m) => m.type === 'sheetAnswer')).toBe(false);
    sam.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(17), base });
    // A bad message after it comes back once the one before it was read.
    sam.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(99), base });
    await sam.take('error');
    expect(sheets).toHaveLength(1);
    await hub.readSheetNotice(notices()[0]!.id);
    expect(notices()).toEqual([]);
  });

  it('takes the same update again once the card moved and came back', async () => {
    cardAt(16);
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    const base = { sheet: values(16), card: values(16) };
    sam.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(17), base });
    await until(() => expect(sheets).toHaveLength(1));
    // The console writes it, then the GM sets the card back, and the sheet takes that.
    cardAt(17);
    cardAt(16);
    // The player sets 17 again, from where both were.
    sam.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(17), base });
    await until(() => expect(sheets).toHaveLength(2));
  });

  it('holds a value both sides changed for the GM’s pick, shown to the player as pending', async () => {
    cardAt(15);
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    const base = { sheet: values(16), card: values(16) };
    sam.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(18), base });
    await until(() => expect(notices()).toHaveLength(1));
    const notice = notices()[0]!;
    expect(notice.conflicts).toEqual([{ field: 'ac', label: 'AC', sheet: '18', card: '15' }]);
    expect(sheets).toEqual([]);
    await sam.take('state', (s) => s.mine.some((c) => c.id === 'brannoc' && !!c.pending));
    // Kept with the campaign, so a restart still asks.
    await until(async () => {
      const saved = JSON.parse(
        await readFile(join(root, 'campaigns', CAMPAIGN, 'sheet-notices.json'), 'utf8'),
      );
      expect(saved.notices).toHaveLength(1);
    });
    // Got it waits for the pick.
    await hub.readSheetNotice(notice.id);
    expect(notices()).toHaveLength(1);
    await hub.pickSheet(notice.id, 'ac', 'sheet');
    expect(sheets).toHaveLength(1);
    expect(sheets[0]!.offer.numbers.ac).toBe(18);
    expect(notices()[0]!.conflicts[0]!.picked).toBe('sheet');
    await sam.take('state', (s) => s.mine.some((c) => c.id === 'brannoc' && !c.pending));
    await hub.readSheetNotice(notice.id);
    expect(notices()).toEqual([]);
  });

  it('answers an older Trifold at once and leaves each value that differs to the GM', async () => {
    cardAt(16);
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(17) });
    expect((await sam.take('sheetAnswer')).accepted).toBe(true);
    await until(() => expect(notices()).toHaveLength(1));
    expect(notices()[0]!.conflicts.map((c) => c.field)).toEqual(['ac']);
    expect(sheets).toEqual([]);
  });

  it('refuses numbers out of the card’s range before anything reads them', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send({ type: 'sheetOffer', creatureId: 'brannoc', offer: offer(99) });
    expect((await sam.take('error')).message).toBe('bad message');
    expect(sheets).toEqual([]);
  });

  it('teaches a card the character it is for, quietly (ADR 0093)', async () => {
    cardAt(17);
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    const base = { sheet: values(17), card: values(17) };
    sam.send({
      type: 'sheetOffer',
      creatureId: 'brannoc',
      offer: offer(17),
      base,
      character: 'K1',
    });
    await until(() => expect(sheets).toHaveLength(1));
    expect(sheets[0]).toMatchObject({ pcId: 'brannoc', character: 'K1' });
    expect(notices()).toEqual([]);
  });

  it('adds a character brought at once, tells the GM of a new card, and hands it over (ADR 0093)', async () => {
    const sam = await phone();
    expect(sam.got[0]).toMatchObject({ type: 'campaign', addsCharacters: true });
    sam.send({ type: 'hello' });
    sam.send({ type: 'sheetOffer', offer: offer(17), label: 'Sam', character: 'K1' });
    expect((await sam.take('waiting')).creatureName).toBe('Brannoc Hale');
    await until(() => expect(sheets).toHaveLength(1));
    const { requestId } = sheets[0]!;
    expect(sheets[0]).toEqual({
      deviceLabel: 'Sam',
      pcId: null,
      offer: offer(17),
      requestId: expect.any(String),
      character: 'K1',
    });
    // Sent again while on its way: not added twice.
    sam.send({ type: 'sheetOffer', offer: offer(17), label: 'Sam', character: 'K1' });
    await sam.take('waiting');
    expect(sheets).toHaveLength(1);
    // The console made the card: here it is the PC already on the table.
    await hub.grantNewPc(requestId!, 'wren', true);
    await sam.take('token');
    expect((await sam.take('sheetAnswer')).accepted).toBe(true);
    await sam.take('state', (s) => s.mine.some((c) => c.id === 'wren'));
    await until(() => expect(notices()).toHaveLength(1));
    expect(notices()[0]).toMatchObject({
      event: 'added',
      from: 'Sam',
      pcId: 'wren',
      name: 'Brannoc Hale',
      changes: ['Fighter 3 · AC 17 · 28 HP'],
      conflicts: [],
    });
  });

  it('gives back a card another device holds only once it is released there', async () => {
    const alex = await phone();
    await alex.join('wren', 'Alex');
    const sam = await phone();
    sam.send({ type: 'hello' });
    sam.send({ type: 'sheetOffer', offer: offer(17), label: 'Sam', character: 'K1' });
    await until(() => expect(sheets).toHaveLength(1));
    await hub.grantNewPc(sheets[0]!.requestId!, 'wren', false);
    expect((await sam.take('error')).message).toBe(
      'Wren Ashby is with another device. Release it there first.',
    );
    expect(held()).toEqual(['wren']);
    // A card it had already is no news to the GM.
    expect(notices()).toEqual([]);
  });

  it('lets a device holding a PC bring a second one, and hands it over beside the first', async () => {
    const alex = await phone();
    await alex.join('wren', 'Alex');
    alex.send({ type: 'sheetOffer', offer: offer(17), label: 'Alex', character: 'K2' });
    expect((await alex.take('waiting')).creatureName).toBe('Brannoc Hale');
    await until(() => expect(sheets).toHaveLength(1));
    // Cancelled: the card is still made, but nobody is waiting for it now.
    alex.send({ type: 'cancel' });
    // A bad message after it comes back once the cancel was read.
    alex.send({ type: 'sheetOffer', creatureId: 'wren', offer: offer(99) });
    await alex.take('error');
    await hub.grantNewPc(sheets[0]!.requestId!, 'brannoc', false);
    expect(held()).toEqual(['wren']);
    alex.send({ type: 'sheetOffer', offer: offer(17), label: 'Alex', character: 'K2' });
    await alex.take('waiting');
    await until(() => expect(sheets).toHaveLength(2));
    await hub.grantNewPc(sheets[1]!.requestId!, 'brannoc', false);
    expect((await alex.take('sheetAnswer')).accepted).toBe(true);
    const state = await alex.take('state', (s) => s.mine.some((c) => c.id === 'brannoc'));
    expect(state.mine.map((c) => c.id).sort()).toEqual(['brannoc', 'wren']);
  });

  it('is kept on the card to read when shared, once for the same sheet, only from its holder', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    alex.send({ type: 'sheetShare', creatureId: 'brannoc', character: null });
    expect((await alex.take('error')).message).toBe('That character isn’t yours on this device.');
    sam.send({ type: 'sheetShare', creatureId: 'brannoc', character: null });
    await until(() =>
      expect(shares).toEqual([{ deviceLabel: 'Sam', pcId: 'brannoc', character: null }]),
    );
  });

  it('takes a sheet from an older Trifold at this version, and refuses one from a newer Trifold', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    const sheet = (schemaVersion: number) =>
      ({
        schemaVersion,
        id: 'K1',
        name: 'Lamplighter',
        kind: 'external',
        edition: '2024',
        numbers: { classText: 'Rogue 3', level: 3 },
        createdAt: '2026-11-24T00:00:00.000Z',
        updatedAt: '2026-11-24T00:00:00.000Z',
      }) as never;
    sam.send({ type: 'sheetShare', creatureId: 'brannoc', character: sheet(1) });
    await until(() => expect(shares).toHaveLength(1));
    expect(shares[0]!.character).toMatchObject({
      schemaVersion: CHARACTER_SCHEMA_VERSION,
      name: 'Lamplighter',
    });
    sam.send({
      type: 'sheetShare',
      creatureId: 'brannoc',
      character: sheet(CHARACTER_SCHEMA_VERSION + 1),
    });
    expect((await sam.take('error')).message).toBe(SHEET_TOO_NEW);
    expect(shares).toHaveLength(1);
  });
});

describe.skipIf(!LAN)('a player’s character picture and name (ADR 0101, ADR 0102)', () => {
  /** A picture's bytes as a page sends them: the PNG signature, then `fill`. */
  const png = (fill = 1, length = 64) => {
    const bytes = Buffer.alloc(length, fill);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    return bytes;
  };
  const picture = (bytes: Buffer, type: 'image/png' | 'image/jpeg' = 'image/png') => ({
    type: 'picture' as const,
    creatureId: 'brannoc',
    picture: { type, data: bytes.toString('base64') },
  });
  const notices = () => status.sheetNotices ?? [];
  const kept = (path: string) => readFile(join(root, 'campaigns', CAMPAIGN, path));

  it('says the table takes pictures, keeps one from the holder in tokens/ and tells the GM', async () => {
    const sam = await phone();
    expect(sam.got[0]).toMatchObject({ type: 'campaign', takesPictures: true });
    await sam.join('brannoc', 'Sam');
    sam.send(picture(png(7)));
    await until(() => expect(pictures).toHaveLength(1));
    expect(pictures[0]).toEqual({
      deviceLabel: 'Sam',
      pcId: 'brannoc',
      path: expect.stringMatching(/^tokens\/[0-9A-Z]{26}\.png$/),
    });
    expect(await kept(pictures[0]!.path)).toEqual(png(7));
    await until(() =>
      expect(notices()).toEqual([
        expect.objectContaining({ from: 'Sam', pcId: 'brannoc', changes: ['New picture'] }),
      ]),
    );
  });

  it('refuses a picture for a PC the device does not hold, and bytes that are not what they say', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    alex.send(picture(png()));
    expect((await alex.take('error')).message).toBe('That character isn’t yours on this device.');
    sam.send(picture(png(), 'image/jpeg'));
    expect((await sam.take('error')).message).toBe('That picture can’t be used.');
    sam.send(picture(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')));
    expect((await sam.take('error')).message).toBe('That picture can’t be used.');
    sam.sendRaw(
      JSON.stringify({
        type: 'picture',
        creatureId: 'brannoc',
        picture: { type: 'image/png', data: 'not base64 at all!' },
      }),
    );
    expect((await sam.take('error')).message).toBe('bad message');
    expect(pictures).toEqual([]);
  });

  it('keeps only the newest of pictures sent close together, once the wait is up', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    // Times from the test's side, so a slow machine cannot make the wait look short: the first
    // is kept after `sent`, and the one that waited no sooner than the wait (300 ms, less a timer’s slack) after it.
    const landed: number[] = [];
    const push = pictures.push.bind(pictures);
    pictures.push = (...e) => (landed.push(Date.now()), push(...e));
    const sent = Date.now();
    sam.send(picture(png(1)));
    await until(() => expect(pictures).toHaveLength(1));
    sam.send(picture(png(2)));
    sam.send(picture(png(3)));
    await until(() => expect(pictures).toHaveLength(2));
    expect(landed[1]! - sent).toBeGreaterThanOrEqual(290);
    expect(await kept(pictures[0]!.path)).toEqual(png(1));
    expect(await kept(pictures[1]!.path)).toEqual(png(3));
    await new Promise((r) => setTimeout(r, 400));
    expect(pictures).toHaveLength(2);
  });

  it('renames the PC from the device holding it, and tells the GM (ADR 0102)', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    const rename = (name: string) =>
      ({
        type: 'intent',
        creatureKind: 'pc',
        creatureId: 'brannoc',
        intent: { kind: 'rename', name },
      }) as const;
    alex.send({ ...rename('Not yours'), clientId: 'save-1' });
    // Named, so the page tells its Save's refusal from any other (audit player-ui-web#8).
    expect(await alex.take('error')).toEqual({
      type: 'error',
      message: 'That character isn’t yours on this device.',
      clientId: 'save-1',
    });
    // The same name again is no change.
    sam.send(rename('Brannoc Hale'));
    sam.send(rename('  Brannoc the Bold '));
    await until(() => expect(intents).toHaveLength(1));
    expect(intents[0]).toMatchObject({
      deviceLabel: 'Sam',
      creatureKind: 'pc',
      creatureId: 'brannoc',
      intent: { kind: 'rename', name: 'Brannoc the Bold' },
    });
    await until(() =>
      expect(notices()).toEqual([
        expect.objectContaining({
          from: 'Sam',
          pcId: 'brannoc',
          name: 'Brannoc the Bold',
          changes: ['Name Brannoc Hale → Brannoc the Bold'],
        }),
      ]),
    );
    sam.sendRaw(JSON.stringify(rename('')));
    expect((await sam.take('error')).message).toBe('bad message');
  });

  it('keeps a waiting picture when its page reconnects before its turn (ADR 0101)', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send(picture(png(1)));
    await until(() => expect(pictures).toHaveLength(1));
    sam.send(picture(png(2)));
    // The phone's Wi-Fi drops and it comes back on a new page while the picture waits.
    await sam.close();
    const again = await phone();
    again.send({ type: 'hello', token: sam.deviceToken! });
    await again.take('state');
    await until(() => expect(pictures).toHaveLength(2));
    expect(pictures[1]).toMatchObject({ deviceLabel: 'Sam', pcId: 'brannoc' });
    expect(await kept(pictures[1]!.path)).toEqual(png(2));
  });

  it('drops a waiting picture when its PC is released before its turn', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send(picture(png(1)));
    await until(() => expect(pictures).toHaveLength(1));
    sam.send(picture(png(2)));
    sam.send({ type: 'releaseOne', creatureKind: 'pc', creatureId: 'brannoc' });
    await until(() => expect(held()).toEqual([]));
    await new Promise((r) => setTimeout(r, 450));
    expect(pictures).toHaveLength(1);
  });
});

describe.skipIf(!LAN)('homebrew sent to the GM', () => {
  const fixture = sampleXml();
  const records = parseCompendiumXml(fixture, {
    sourceId: 'homebrew',
    defaultEdition: '2014',
  }).records;
  const spell = records.find((r) => r.kind === 'spell')!;
  const monster = records.find((r) => r.kind === 'monster')!;

  it('waits for the GM from a device at the table, replacing the same record sent again', async () => {
    const sam = await phone();
    sam.send({ type: 'hello' });
    sam.send({ type: 'homebrewOffer', record: spell });
    expect((await sam.take('error')).message).toBe('Join the table to send your GM homebrew.');
    await sam.join('brannoc', 'Sam');
    sam.send({ type: 'homebrewOffer', record: spell });
    const ask = await until(() => {
      expect(homebrewAsks()).toHaveLength(1);
      return homebrewAsks()[0]!;
    });
    expect(ask.label).toBe('Sam');
    expect(ask.record.id).toBe(spell.id);
    await hub.answerHomebrew(ask.requestId, true);
    expect(homebrewAsks()).toEqual([]);
  });

  it('takes no creature and no record of another source', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send({ type: 'homebrewOffer', record: monster });
    expect((await sam.take('error')).message).toBe(
      'Only homebrew records that aren’t creatures can be sent.',
    );
    await new Promise((r) => setTimeout(r, 1100));
    sam.send({ type: 'homebrewOffer', record: { ...spell, sourceId: 'file-a' } });
    expect((await sam.take('error')).message).toBe(
      'Only homebrew records that aren’t creatures can be sent.',
    );
    expect(homebrewAsks()).toEqual([]);
  });
});

describe.skipIf(!LAN)('stopping', () => {
  it('tells every page the table closed, and saves who was there', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await hub.stop();
    await sam.take('closed');
    expect(status.state).toBe('off');
    const disk = JSON.parse(
      await readFile(join(root, 'campaigns', CAMPAIGN, 'players.json'), 'utf8'),
    ) as { devices: { label: string }[] };
    expect(disk.devices.map((d) => d.label)).toEqual(['Sam']);
  });

  it('forgets the rolls it made, so the next table shares none of them as its own', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    sam.send({ type: 'roll', expression: '1d20' });
    const made = (await sam.take('rolled')).roll;
    await hub.stop();
    await sam.take('closed');
    status = await hub.start(CAMPAIGN);
    hub.push(snapshot());
    const again = await phone();
    again.send({ type: 'hello', token: sam.deviceToken! });
    await again.take('conversations');
    const shared = { label: 'Mine', expression: '1d20', total: 20, faces: '' };
    again.send({
      type: 'messageSend',
      as: 'brannoc',
      text: '',
      sharedRoll: { ...shared, tableId: made.id },
    });
    expect((await again.take('messageNew')).message.attachment).toMatchObject({
      total: 20,
      made: 'private',
    });
  });
});

describe.skipIf(!LAN)('characters leaving the campaign (ADR 0093)', () => {
  const notices = () => status.sheetNotices ?? [];
  /** The table with Brannoc's card knowing its character, and the cards in `gone` left. */
  const pushWith = (gone: string[] = []) => {
    const s = snapshot();
    const creatures = s.creatures.map((c) => (c.id === 'brannoc' ? { ...c, character: 'K1' } : c));
    hub.push({
      ...s,
      creatures: creatures.filter((c) => !gone.includes(c.id)),
      left: creatures
        .filter((c) => gone.includes(c.id))
        .map((c) => ({
          id: c.id,
          name: c.name,
          ...(c.character ? { character: c.character } : {}),
        })),
    });
  };

  it('takes a character out for the device holding it, tells the GM and answers removed', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send({ type: 'leave', creatureId: 'brannoc', character: 'K1' });
    expect(await sam.take('removed')).toEqual({
      type: 'removed',
      creatureId: 'brannoc',
      name: 'Brannoc Hale',
      character: 'K1',
    });
    expect(lefts).toEqual([{ deviceLabel: 'Sam', pcId: 'brannoc' }]);
    await until(() => expect(held()).toEqual([]));
    await until(() => expect(notices()).toHaveLength(1));
    expect(notices()[0]).toMatchObject({
      event: 'left',
      from: 'Sam',
      pcId: 'brannoc',
      name: 'Brannoc Hale',
      changes: [],
    });
  });

  it('takes out a card another device does not hold only by the character it knows', async () => {
    pushWith();
    const alex = await phone();
    await alex.join('wren', 'Alex');
    alex.send({ type: 'leave', creatureId: 'brannoc', character: 'K9' });
    // Answered, so a player's Trifold stops asking, but nothing changes at the table.
    expect((await alex.take('removed')).creatureId).toBe('brannoc');
    expect(lefts).toEqual([]);
    alex.send({ type: 'leave', creatureId: 'brannoc', character: 'K1' });
    await alex.take('removed');
    expect(lefts).toEqual([{ deviceLabel: 'Alex', pcId: 'brannoc' }]);
    expect(held()).toEqual(['wren']);
  });

  it('lets go of a card the GM removed, at once, or when its device next connects', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    const alex = await phone();
    await alex.join('wren', 'Alex');
    const token = alex.deviceToken!;
    await alex.close();
    pushWith(['brannoc', 'wren']);
    expect(await sam.take('removed')).toEqual({
      type: 'removed',
      creatureId: 'brannoc',
      name: 'Brannoc Hale',
      character: 'K1',
    });
    // Alex's device is away: it keeps its claim until it can be told.
    await until(() => expect(held()).toEqual(['wren']));
    const back = await phone();
    back.send({ type: 'hello', token });
    expect((await back.take('removed')).creatureId).toBe('wren');
    await until(() => expect(held()).toEqual([]));
    // The GM removed them: nothing for the GM to read.
    expect(lefts).toEqual([]);
    expect(notices()).toEqual([]);
  });
});

describe.skipIf(!LAN)('messages between the GM and the players (ADR 0103)', () => {
  const say = (as: string, text: string, conversationId?: string) =>
    ({ type: 'messageSend', as, text, ...(conversationId ? { conversationId } : {}) }) as const;

  it('sends a page the conversations of the PCs it holds, and each new message to members only', async () => {
    const sam = await phone();
    const alex = await phone();
    expect(sam.got[0]).toMatchObject({ type: 'campaign', messages: true });
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    const first = await sam.take('conversations');
    expect(first.list).toEqual([]);
    expect(first.party.map((p) => p.id).sort()).toEqual(['brannoc', 'wren']);

    // A player's first message starts their conversation with the GM.
    sam.send(say('brannoc', '  Is the bridge safe?  '));
    const started = await sam.take('conversation');
    expect(started.conversation).toMatchObject({ kind: 'direct', members: ['brannoc'] });
    const got = await sam.take('messageNew');
    expect(got.message).toMatchObject({
      from: 'brannoc',
      text: 'Is the bridge safe?',
      deviceLabel: 'Sam',
    });
    await until(() => expect(talked.some((c) => c.kind === 'message')).toBe(true));
    const id = started.conversation.id;
    const file = JSON.parse(
      await readFile(join(root, 'campaigns', CAMPAIGN, 'messages', `${id}.json`), 'utf8'),
    ) as { messages: unknown[] };
    expect(file.messages).toHaveLength(1);

    // The GM answers through main; only Brannoc's holder hears.
    await talk.send(CAMPAIGN, { from: 'gm', conversationId: id, text: 'It creaks.' });
    const answer = await sam.take('messageNew');
    expect(answer.message).toMatchObject({ from: 'gm', text: 'It creaks.' });
    await new Promise((r) => setTimeout(r, 100));
    expect(alex.got.some((m) => m.type === 'messageNew' || m.type === 'conversation')).toBe(false);

    // What a player writes they have read; the GM's answer they read, and the mark comes back to
    // the reader's own pages as a mark alone, never as the whole conversation again.
    expect(started.conversation.read).toEqual({ brannoc: got.message.id });
    const talkSince = (from: number) =>
      sam.got
        .slice(from)
        .filter((m) => m.type.startsWith('conversation') || m.type === 'messageNew')
        .map((m) => m.type);
    let before = sam.got.length;
    sam.send({ type: 'messageRead', as: 'brannoc', conversationId: id, upTo: answer.message.id });
    const read = await sam.take('conversationRead');
    expect(read).toEqual({
      type: 'conversationRead',
      conversationId: id,
      reader: 'brannoc',
      upTo: answer.message.id,
    });
    expect(talkSince(before)).toEqual(['conversationRead']);

    // The GM's own read mark is no page's to show: nothing is sent for it.
    sam.send(say('brannoc', 'Thanks.'));
    const thanks = await sam.take('messageNew', (m) => m.message.text === 'Thanks.');
    before = sam.got.length;
    await talk.read(CAMPAIGN, id, 'gm', thanks.message.id);
    await until(() => expect(talked.some((c) => c.kind === 'read' && c.who === 'gm')).toBe(true));
    await new Promise((r) => setTimeout(r, 100));
    expect(talkSince(before)).toEqual([]);
    expect(alex.got.some((m) => m.type === 'conversationRead')).toBe(false);
  });

  it('starts a player’s group with the GM in it, and lets only its starter add to it', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    await alex.take('conversations');
    sam.send({ type: 'conversationStart', as: 'brannoc', members: ['wren'], text: 'Plan?' });
    const group = await alex.take('conversation');
    expect(group.conversation).toMatchObject({
      kind: 'group',
      members: ['brannoc', 'wren'],
      startedBy: 'brannoc',
    });
    await alex.take('messageNew');
    alex.send({
      type: 'conversationAdd',
      as: 'wren',
      conversationId: group.conversation.id,
      members: ['brannoc'],
    });
    expect((await alex.take('error')).message).toBe('Only your GM can change this conversation.');
    // The GM takes its starter out; the starter cannot add themself back.
    await talk.edit(CAMPAIGN, group.conversation.id, 'gm', { members: ['wren'] });
    sam.send({
      type: 'conversationAdd',
      as: 'brannoc',
      conversationId: group.conversation.id,
      members: ['brannoc'],
    });
    expect((await sam.take('error')).message).toBe('That conversation isn’t yours.');
    expect(
      (await talk.list(CAMPAIGN)).find((c) => c.id === group.conversation.id)?.members,
    ).toEqual(['wren']);
    // Members are the campaign's PCs.
    sam.send({ type: 'conversationStart', as: 'brannoc', members: ['nobody'], text: 'Hi' });
    expect((await sam.take('error')).message).toBe('That character is not in this campaign.');
  });

  it('answers a send that names itself: kept, or refused by that name', async () => {
    const sam = await phone();
    expect(sam.got[0]).toMatchObject({ type: 'campaign', confirmsSends: true });
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    sam.send({ ...say('brannoc', 'Hello'), clientId: 'one' });
    expect(await sam.take('messageSent')).toEqual({ type: 'messageSent', clientId: 'one' });
    sam.send({ ...say('wren', 'Hi'), clientId: 'two' });
    expect(await sam.take('error')).toEqual({
      type: 'error',
      message: 'You no longer hold that character.',
      clientId: 'two',
    });
    // A page that names nothing is answered as before.
    sam.send(say('brannoc', 'Unnamed'));
    await sam.take('messageNew', (m) => m.message.text === 'Unnamed');
    await new Promise((r) => setTimeout(r, 100));
    expect(sam.got.filter((m) => m.type === 'messageSent')).toHaveLength(1);
  });

  it('keeps a send tried again under its name once, and answers it again (audit msg-gm#9)', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    sam.send({ ...say('brannoc', 'Once'), clientId: 'again' });
    expect(await sam.take('messageSent')).toEqual({ type: 'messageSent', clientId: 'again' });
    // The answer was lost; the page sends the same message under the same name.
    sam.send({ ...say('brannoc', 'Once'), clientId: 'again' });
    expect(await sam.take('messageSent')).toEqual({ type: 'messageSent', clientId: 'again' });
    const kept = (await talk.list(CAMPAIGN))
      .flatMap((c) => c.messages)
      .filter((m) => m.text === 'Once');
    expect(kept).toHaveLength(1);
  });

  it('answers a group started, members added and an item taken, each once (msg-player#9)', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    const start: Extract<ClientMessage, { type: 'conversationStart' }> = {
      type: 'conversationStart',
      as: 'brannoc',
      members: ['wren'],
      text: 'Rooftop?',
      clientId: 'g1',
    };
    sam.send(start);
    expect(await sam.take('messageSent')).toEqual({ type: 'messageSent', clientId: 'g1' });
    // Its answer lost, the page starts it again under the same name: one group.
    sam.send(start);
    expect(await sam.take('messageSent')).toEqual({ type: 'messageSent', clientId: 'g1' });
    const groups = (await talk.list(CAMPAIGN)).filter((c) => c.kind === 'group');
    expect(groups).toHaveLength(1);
    // A refusal names it.
    sam.send({ ...start, members: ['nobody'], clientId: 'g2' });
    expect(await sam.take('error')).toMatchObject({ clientId: 'g2' });
    sam.send({
      type: 'conversationAdd',
      as: 'brannoc',
      conversationId: groups[0]!.id,
      members: ['wren'],
      clientId: 'a1',
    });
    expect(await sam.take('messageSent')).toEqual({ type: 'messageSent', clientId: 'a1' });
  });

  it('names a send it cannot read in its refusal (audit msg-gm#8)', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    // A shape this table does not know, from a newer page.
    sam.send({ ...say('brannoc', 'New'), clientId: 'odd', roll: 42 } as unknown as ClientMessage);
    expect(await sam.take('error')).toEqual({
      type: 'error',
      message: 'This message can’t be sent to this table.',
      clientId: 'odd',
    });
  });

  it('refuses writing as a PC the device does not hold, and too many messages at once', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send(say('wren', 'Hello'));
    expect((await sam.take('error')).message).toBe('You no longer hold that character.');
    for (let i = 0; i < 11; i += 1) sam.send(say('brannoc', `Message ${i}`));
    expect((await sam.take('error')).message).toMatch(/a lot of messages at once/);
    await until(async () => expect((await talk.list(CAMPAIGN))[0]?.messages).toHaveLength(10));
  });

  it('keeps a player’s picture in messages/pictures/ and serves it only while a member is here', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    const bytes = Buffer.alloc(64, 5);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
    sam.send({
      type: 'messageSend',
      as: 'brannoc',
      text: '',
      picture: { type: 'image/png', data: bytes.toString('base64'), width: 10, height: 8 },
    });
    const got = await sam.take('messageNew');
    // The page is never told the file's name; it asks by the message.
    expect(got.message.attachment).toEqual({ kind: 'picture', width: 10, height: 8 });
    expect(got.message.text).toBeUndefined();
    const kept = talked.find((c) => c.kind === 'message');
    const path = kept?.kind === 'message' ? messagePicturePath(kept.message) : undefined;
    expect(path).toMatch(/^messages\/pictures\/[0-9A-Z]{26}\.png$/);
    expect(await readFile(join(root, 'campaigns', CAMPAIGN, path!))).toEqual(bytes);

    const url = `/m/${got.conversationId}/${got.message.id}`;
    const served = await http(port, url);
    expect(served.status).toBe(200);
    expect(served.body).toEqual(bytes);
    expect((await http(port, `/m/${got.conversationId}/nope`)).status).toBe(404);
    await hub.release({ kind: 'pc', id: 'brannoc' });
    await until(async () => expect((await http(port, url)).status).toBe(404));
  });

  it('refuses a picture that is not what it says, and keeps nothing of a message refused', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    sam.send({
      type: 'messageSend',
      as: 'brannoc',
      text: 'Look',
      picture: { type: 'image/png', data: Buffer.from('<svg/>').toString('base64') },
    });
    expect((await sam.take('error')).message).toBe('That picture can’t be used.');
    // A message to a conversation the PC is not in is refused before its picture is written.
    const conversation = await talk.start(CAMPAIGN, { from: 'gm', members: ['wren'] });
    const png = Buffer.alloc(32, 1);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png);
    sam.send({
      type: 'messageSend',
      as: 'brannoc',
      conversationId: conversation.id,
      text: '',
      picture: { type: 'image/png', data: png.toString('base64') },
    });
    expect((await sam.take('error')).message).toBe('That character is not in this conversation.');
    // Nothing at all to send is refused too.
    sam.send({ type: 'messageSend', as: 'brannoc', text: '   ' });
    expect((await sam.take('error')).message).toBe('Write something first.');
    const pictures = await readdir(join(root, 'campaigns', CAMPAIGN, 'messages', 'pictures')).catch(
      () => [],
    );
    expect(pictures).toEqual([]);
  });

  it('sends a kind of attachment a page does not show as a line of text (ADR 0076)', async () => {
    const older = await phone();
    await older.join('brannoc', 'Sam', {
      app: '0.4.0',
      accepts: ['picture', 'roll', 'record', 'handout'],
    });
    await older.take('conversations');
    const newer = await phone();
    await newer.join('wren', 'Jo', { app: '0.0.0-test' });
    await newer.take('conversations');
    const conversation = await talk.start(CAMPAIGN, {
      from: 'gm',
      members: ['brannoc', 'wren'],
    });
    await talk.send(CAMPAIGN, {
      from: 'gm',
      conversationId: conversation.id,
      text: 'For the climb',
      attachment: { kind: 'item', name: 'Rope', quantity: 2, state: 'offered' },
    });
    const plain = (await older.take('messageNew')).message;
    expect(plain).not.toHaveProperty('attachment');
    expect(plain.text).toBe('For the climb\n\nItem: 2 × Rope (needs a newer Trifold to show)');
    // A page that names no kinds is taken to show those there were before it could.
    expect((await newer.take('messageNew')).message.attachment).toMatchObject({ kind: 'item' });
    // The log notes a page on another version once.
    const logged = vi.mocked(logger.info).mock.calls.map(([line]) => line);
    expect(logged.filter((l) => l.includes('Trifold 0.4.0 joined'))).toHaveLength(1);
    expect(logged.some((l) => l.includes('Trifold 0.0.0-test joined'))).toBe(false);
  });

  it('sends a party change alone to a page that knows how, and the list again to an older one', async () => {
    const newer = await phone();
    await newer.join('brannoc', 'Sam', { accepts: [...MESSAGE_ATTACHMENT_KINDS] });
    await newer.take('conversations');
    const older = await phone();
    await older.join('wren', 'Jo');
    await older.take('conversations');
    const s = snapshot();
    hub.push({
      ...s,
      creatures: s.creatures.map((c) =>
        c.id === 'brannoc' ? { ...c, name: 'Brannoc the Bold' } : c,
      ),
    });
    const renamed = (party: { id: string; name: string }[]) =>
      party.find((p) => p.id === 'brannoc')?.name;
    expect(renamed((await newer.take('talkParty')).party)).toBe('Brannoc the Bold');
    expect(renamed((await older.take('conversations')).party)).toBe('Brannoc the Bold');
    expect(newer.got.filter((m) => m.type === 'conversations')).toHaveLength(1);
  });

  it('names a PC no longer on the table that a conversation names (audit msg-player#14)', async () => {
    hub.push({
      ...snapshot(),
      otherPcs: [
        { id: 'vex', name: 'Vex' },
        { id: 'odo', name: 'Odo' },
      ],
    });
    await talk.start(CAMPAIGN, { from: 'gm', members: ['brannoc', 'vex'], title: 'Old friends' });
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    const got = await sam.take('conversations');
    // Only the names the list needs, and none a player could pick.
    expect(got.names).toEqual([{ id: 'vex', name: 'Vex' }]);
    expect(got.party.map((p) => p.id)).not.toContain('vex');
  });

  it('sends a page that reconnects only the conversations that changed (audit msg-gm#4)', async () => {
    await talk.send(CAMPAIGN, { from: 'gm', pcId: 'brannoc', text: 'Hello' });
    const group = await talk.start(CAMPAIGN, {
      from: 'gm',
      members: ['brannoc', 'wren'],
      title: 'The rooftop',
    });
    const sam = await phone();
    await sam.join('brannoc', 'Sam', { accepts: [...MESSAGE_ATTACHMENT_KINDS] });
    const first = await sam.take('conversations');
    expect(first.list).toHaveLength(2);
    const resume = first.resume!;
    expect(resume).toEqual(expect.any(String));
    await sam.close();
    // While the phone is away, the group hears something; the direct conversation does not.
    await talk.send(CAMPAIGN, { from: 'gm', conversationId: group.id, text: 'Up here' });

    const again = await phone();
    again.send({
      type: 'hello',
      token: sam.deviceToken!,
      accepts: [...MESSAGE_ATTACHMENT_KINDS],
      talkResume: resume,
    });
    const back = await again.take('conversationsResume');
    expect(back.list.map((c) => c.id)).toEqual([group.id]);
    expect(back.list[0]!.messages.at(-1)?.text).toBe('Up here');
    expect(back.keep).toEqual(first.list.filter((c) => c.id !== group.id).map((c) => c.id));
    expect(back.resume).not.toBe(resume);

    // A resume the table does not know (a restart, another device's) gets the whole list.
    const stranger = await phone();
    stranger.send({ type: 'hello', token: sam.deviceToken!, talkResume: 'made-up' });
    expect((await stranger.take('conversations')).list).toHaveLength(2);
  });

  it('rolls into a conversation at the table, shown there and nowhere else', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    sam.send({ type: 'messageSend', as: 'brannoc', text: 'Sneaking past', roll: '2d6+1' });
    const got = await sam.take('messageNew');
    expect(got.message.text).toBe('Sneaking past');
    const roll = got.message.attachment;
    expect(roll).toMatchObject({
      kind: 'roll',
      by: 'Brannoc Hale',
      label: '2d6+1',
      expression: '2d6+1',
      made: 'table',
    });
    expect(roll?.kind === 'roll' && roll.total).toBeGreaterThanOrEqual(3);
    expect(roll?.kind === 'roll' && roll.total).toBeLessThanOrEqual(13);
    // Not a table roll for the roll logs: the next `rolled` the device hears is a real one.
    sam.send({ type: 'roll', expression: '1d4' });
    expect((await sam.take('rolled')).roll.expression).toBe('1d4');
    // A roll the table cannot read is refused, and nothing is kept.
    sam.send({ type: 'messageSend', as: 'brannoc', text: '', roll: 'lots of dice' });
    expect((await sam.take('error')).message).toMatch(/^Cannot read/);
  });

  it('shares a table roll as the table made it, and a player’s own roll marked as theirs', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    sam.send({ type: 'roll', expression: '1d20+3', for: 'Stealth check' });
    const made = (await sam.take('rolled')).roll;
    // The page says the total was 30: the table shares its own record of the roll.
    sam.send({
      type: 'messageSend',
      as: 'brannoc',
      text: '',
      sharedRoll: {
        tableId: made.id,
        label: 'Anything',
        expression: '1d20+3',
        total: 30,
        faces: '',
      },
    });
    expect((await sam.take('messageNew')).message.attachment).toEqual({
      kind: 'roll',
      by: 'Brannoc Hale',
      label: 'Stealth check: 1d20+3',
      expression: '1d20+3',
      total: made.total,
      faces: made.faces,
      ...(made.outcome ? { outcome: made.outcome } : {}),
      made: 'table',
    });
    // A roll the table has no record of from this device is the player's own.
    const own = { label: '4d6kh3', expression: '4d6kh3', total: 15, faces: '4d6: 6, 5, 4, 1' };
    sam.send({
      type: 'messageSend',
      as: 'brannoc',
      text: '',
      sharedRoll: { ...own, tableId: 'x' },
    });
    expect((await sam.take('messageNew')).message.attachment).toEqual({
      kind: 'roll',
      by: 'Brannoc Hale',
      ...own,
      made: 'private',
    });
    // A roll made by another device is not this one's to share as the table's.
    const pip = await phone();
    await pip.join('wren', 'Pip');
    await pip.take('conversations');
    pip.send({
      type: 'messageSend',
      as: 'wren',
      text: '',
      sharedRoll: { tableId: made.id, label: 'Mine', expression: '1d20', total: 20, faces: '' },
    });
    const pips = (await pip.take('messageNew')).message.attachment;
    expect(pips).toMatchObject({ by: 'Wren Ashby', total: 20, made: 'private' });
    // One thing beside the text.
    sam.send({ type: 'messageSend', as: 'brannoc', text: '', roll: '1d4', sharedRoll: own });
    expect((await sam.take('error')).message).toBe('A message carries one thing beside its text.');
  });

  it('carries a record a player sends as it is, and one thing only (ADR 0103)', async () => {
    const spell = parseCompendiumXml(sampleXml(), {
      sourceId: 'xml-player',
      defaultEdition: '2024',
    }).records.find((r) => r.kind === 'spell')!;
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    sam.send({ type: 'messageSend', as: 'brannoc', text: 'This one?', record: spell });
    const got = await sam.take('messageNew');
    expect(got.message.attachment).toEqual({ kind: 'record', record: spell });
    expect(got.message.text).toBe('This one?');
    sam.send({ type: 'messageSend', as: 'brannoc', text: '', roll: '1d4', record: spell });
    expect((await sam.take('error')).message).toBe('A message carries one thing beside its text.');
  });

  it('holds a player’s record, and what a page is sent at once, to a size (ADR 0103)', async () => {
    const spell = parseCompendiumXml(sampleXml(), {
      sourceId: 'xml-player',
      defaultEdition: '2024',
    }).records.find((r) => r.kind === 'spell')!;
    const long = (n: number) =>
      ({ ...spell, data: { ...spell.data, text: 'x'.repeat(n) } }) as typeof spell;
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    sam.send({ type: 'messageSend', as: 'brannoc', text: 'Big', record: long(TALK_RECORD_BYTES) });
    expect((await sam.take('error')).message).toBe(
      'That record is too large to send in a message.',
    );
    // The GM's records add up past what a player's Trifold takes in one message, across two
    // conversations: a page is sent the latest that fit, and asks for the rest.
    const group = await talk.start(CAMPAIGN, { from: 'gm', members: ['brannoc', 'wren'] });
    for (const to of [{ pcId: 'brannoc' }, { conversationId: group.id }]) {
      for (let i = 0; i < 4; i += 1) {
        await talk.send(CAMPAIGN, {
          from: 'gm',
          text: `Page ${i}`,
          attachment: { kind: 'record', record: long(700 * 1024) },
          ...to,
        });
      }
    }
    const pip = await phone();
    await pip.join('brannoc', 'Pip');
    const { list } = await pip.take('conversations');
    expect(list).toHaveLength(2);
    expect(messagesBytes(list.flatMap((c) => c.messages))).toBeLessThanOrEqual(TALK_SEND_BYTES);
    // The latest conversation whole; the other's latest that fit, and the word that there is more.
    expect(list.map((c) => [c.messages.length, c.more])).toEqual([
      [4, false],
      [1, true],
    ]);
    // History goes on from the oldest a page has.
    const first = list[1]!;
    pip.send({ type: 'messageHistory', conversationId: first.id, before: first.messages[0]!.id });
    const older = await pip.take('messageHistory');
    expect(older.messages.length).toBeGreaterThan(0);
  });

  it('tells a page when older messages cannot be read', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    const of = vi.spyOn(talk, 'of').mockRejectedValueOnce(new Error('newer than this app'));
    sam.send({ type: 'messageHistory', conversationId: 'x', before: 'y' });
    expect((await sam.take('error')).message).toBe('Older messages could not be read.');
    of.mockRestore();
  });

  it('offers a player’s item until another member takes it, and tells both (ADR 0103)', async () => {
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    await sam.take('conversations');
    await alex.take('conversations');
    const group = await talk.start(CAMPAIGN, { from: 'gm', members: ['brannoc', 'wren'] });
    await sam.take('conversation');
    await alex.take('conversation');
    // What the page says of who took it, or a record, is not the table's to take from it.
    sam.send({
      type: 'messageSend',
      as: 'brannoc',
      conversationId: group.id,
      text: 'Catch',
      item: {
        kind: 'item',
        name: 'Rope',
        quantity: 2,
        from: { characterId: 'char-b', itemId: 'i1' },
        state: 'taken',
        taken: { by: 'brannoc', at: '2026-12-13T10:00:00.000Z' },
      },
    });
    const offered = await alex.take('messageNew');
    await sam.take('messageNew');
    expect(offered.message.attachment).toEqual({
      kind: 'item',
      name: 'Rope',
      quantity: 2,
      from: { characterId: 'char-b', itemId: 'i1' },
      state: 'offered',
    });
    const messageId = offered.message.id;
    // Its giver cannot take it; another member can, onto their character's sheet.
    sam.send({
      type: 'messageItem',
      as: 'brannoc',
      conversationId: group.id,
      messageId,
      action: 'take',
    });
    expect((await sam.take('error')).message).toMatch(/take it back/);
    alex.send({
      type: 'messageItem',
      as: 'wren',
      conversationId: group.id,
      messageId,
      action: 'take',
      characterId: 'char-w',
    });
    // Both hear of it as the message again, changed.
    const forGiver = await sam.take('messageNew', (m) => m.message.id === messageId);
    expect(forGiver.message.attachment).toMatchObject({
      state: 'taken',
      taken: { by: 'wren', characterId: 'char-w' },
    });
    await alex.take('messageNew', (m) => m.message.id === messageId);
    await until(() => expect(talked.some((c) => c.kind === 'changed')).toBe(true));
    sam.send({
      type: 'messageItem',
      as: 'brannoc',
      conversationId: group.id,
      messageId,
      action: 'return',
    });
    expect((await sam.take('error')).message).toBe('That item was already taken.');
  });

  it('keeps an item’s character ids only when they can be the sender’s (ADR 0103)', async () => {
    const s = snapshot();
    const known = { brannoc: 'char-b', wren: 'char-w' } as Record<string, string>;
    hub.push({
      ...s,
      creatures: s.creatures.map((c) => (known[c.id] ? { ...c, character: known[c.id] } : c)),
    });
    const sam = await phone();
    const alex = await phone();
    await sam.join('brannoc', 'Sam');
    await alex.join('wren', 'Alex');
    await sam.take('conversations');
    await alex.take('conversations');
    const group = await talk.start(CAMPAIGN, { from: 'gm', members: ['brannoc', 'wren'] });
    await sam.take('conversation');
    await alex.take('conversation');
    const give = (characterId: string) =>
      sam.send({
        type: 'messageSend',
        as: 'brannoc',
        conversationId: group.id,
        text: '',
        item: {
          kind: 'item',
          name: 'Torch',
          quantity: 1,
          from: { characterId, itemId: 'i1' },
          state: 'offered',
        },
      });
    // A row of Wren's character, given as Brannoc, keeps no row; Brannoc's own row stays.
    give('char-w');
    const forged = await alex.take('messageNew');
    expect(forged.message.attachment).toEqual({
      kind: 'item',
      name: 'Torch',
      quantity: 1,
      state: 'offered',
    });
    give('char-b');
    const own = await alex.take('messageNew', (m) => m.message.id !== forged.message.id);
    expect(own.message.attachment).toMatchObject({ from: { characterId: 'char-b', itemId: 'i1' } });
    // Taken as Wren onto Brannoc's character: taken, onto no one's sheet.
    alex.send({
      type: 'messageItem',
      as: 'wren',
      conversationId: group.id,
      messageId: own.message.id,
      action: 'take',
      characterId: 'char-b',
    });
    const taken = await alex.take(
      'messageNew',
      (m) =>
        m.message.id === own.message.id &&
        m.message.attachment?.kind === 'item' &&
        m.message.attachment.state === 'taken',
    );
    expect(taken.message.attachment).toMatchObject({ state: 'taken', taken: { by: 'wren' } });
    expect(
      taken.message.attachment?.kind === 'item' && taken.message.attachment.taken?.characterId,
    ).toBeFalsy();
  });

  it('serves a handout’s pictures by their place, only while a member is here', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    const dir = join(root, 'campaigns', CAMPAIGN, 'messages', 'pictures');
    await mkdir(dir, { recursive: true });
    const first = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const second = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 2]);
    await writeFile(join(dir, '01J00000000000000000000001.png'), first);
    await writeFile(join(dir, '01J00000000000000000000002.png'), second);
    await talk.send(CAMPAIGN, {
      from: 'gm',
      pcId: 'brannoc',
      text: '',
      attachment: {
        kind: 'handout',
        title: 'Hesper’s letter',
        body: '![a](picture:0) ![b](picture:1)',
        pictures: [
          { path: 'messages/pictures/01J00000000000000000000001.png' },
          { path: 'messages/pictures/01J00000000000000000000002.png', width: 4, height: 2 },
        ],
      },
    });
    const got = await sam.take('messageNew');
    // The page gets the handout without where its pictures are kept.
    expect(got.message.attachment).toMatchObject({
      kind: 'handout',
      pictures: [{}, { width: 4, height: 2 }],
    });
    const url = `/m/${got.conversationId}/${got.message.id}`;
    expect((await http(port, url)).body).toEqual(first);
    expect((await http(port, `${url}/1`)).body).toEqual(second);
    expect((await http(port, `${url}/2`)).status).toBe(404);
    await hub.release({ kind: 'pc', id: 'brannoc' });
    await until(async () => expect((await http(port, `${url}/1`)).status).toBe(404));
  });

  it('takes a PC’s conversations from a device that lets it go', async () => {
    const sam = await phone();
    await sam.join('brannoc', 'Sam');
    await sam.take('conversations');
    await talk.send(CAMPAIGN, { from: 'gm', pcId: 'brannoc', text: 'Welcome.' });
    await sam.take('messageNew');
    await hub.release({ kind: 'pc', id: 'brannoc' });
    await sam.take('conversations', (m) => m.list.length === 0);
  });
});

describe.skipIf(!LAN)('a page the table cannot send to fast enough (audit msg-gm#7)', () => {
  it('holds its views while it is behind, then sends only the newest once it drains', async () => {
    const sam = await phone();
    await sam.join('brannoc', "Sam's phone");
    const [client] = (hub as unknown as { clients: Set<Client> }).clients;
    let buffered = BEHIND_BYTES + 1;
    Object.defineProperty(client!.socket, 'bufferedAmount', { get: () => buffered });
    const states = () => sam.got.filter((m) => m.type === 'state').length;
    const before = states();
    const at = (x: number) => {
      const s = snapshot();
      hub.push({
        ...s,
        scene: { ...s.scene!, tokens: s.scene!.tokens.map((t) => ({ ...t, x })) },
      });
    };
    at(5);
    await new Promise((r) => setTimeout(r, 200));
    at(7);
    await new Promise((r) => setTimeout(r, 200));
    expect(states()).toBe(before);
    buffered = 0;
    const caught = await sam.take('state', () => true);
    expect(caught.map?.tokens.map((t) => t.x)).toEqual([7, 7]);
    expect(states()).toBe(before + 1);
  });
});

describe('a message too large for a player’s Trifold (audit 2026-12-13)', () => {
  it('is counted in UTF-8 bytes, under the 8 MiB a player’s Trifold takes', () => {
    expect(MAX_SEND_BYTES).toBeLessThan(8 * 1024 * 1024);
    expect(tooLargeToSend('{"type":"state"}')).toBe(false);
    expect(tooLargeToSend('x'.repeat(MAX_SEND_BYTES))).toBe(false);
    expect(tooLargeToSend('x'.repeat(MAX_SEND_BYTES + 1))).toBe(true);
    // Fewer characters than the limit, but two bytes each.
    expect(tooLargeToSend('é'.repeat(MAX_SEND_BYTES / 2 + 1))).toBe(true);
  });
});
