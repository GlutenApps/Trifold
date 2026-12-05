import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { extname, resolve, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { ulid } from 'ulid';
import { z } from 'zod';
import {
  hostAllowed,
  isPrivateAddress,
  portsToTry,
  tableUrl,
  viewFor,
  visibleTokenIds,
  afterWrongPin,
  companionsOf,
  creatureKey,
  DragLocks,
  dropProblem,
  movementLocked,
  snapToCell,
  PREVIEWS_PER_SECOND,
  controller,
  summonProblem,
  rollForTable,
  SHEET_SHARE_BYTES,
  TABLE_PROTOCOL,
  TABLE_ROLL_MAX_LENGTH,
  type TableRoll,
  type AnyCreatureKind,
  type SummonRequest,
  type TableSummonEvent,
  type TableToken,
  decideClaim,
  CONDITION_NAMES,
  intentProblem,
  pinLocked,
  UNDO_MS,
  type Claim,
  type PinTries,
} from '@trifold/rules';
import { NOTHING_SHARED, type SharedContent } from './sharedContent';
import type {
  ClientMessage,
  CreatureKind,
  ReclaimMode,
  ServerMessage,
  TableIntent,
  TableIntentEvent,
  TableSheetEvent,
  TableSheetShareEvent,
  TableTokenEvent,
  SheetOffer,
  TableReleaseTarget,
  TableSnapshot,
  TableStatus,
} from '@trifold/api';
import {
  CompendiumRecord,
  PlayerSheet,
  SheetUrl,
  TableNumbers,
  type PlayerDevice,
} from '@trifold/schema';
import type { AppConfigStore } from '../appConfig';
import type { IconResources } from '../icons';
import type { LibrarySession } from '../library/session';
import { errorMessage, type Logger } from '../log';
import { resolveMediaIcon, resolveMediaPath } from '../media';
import { lanAddresses, listenOnFirstFreePort, type BoundListener, type LanAddress } from './listen';
import { MdnsResponder } from './mdns';
import { pinMatches, PlayersStore } from './players';
import { requestPath } from './requestPath';

/** Client messages, checked before anything reads them (CLAUDE.md: validate every intent). */
const Int = z.number().int().min(-100_000).max(100_000);
const IntentSchema: z.ZodType<TableIntent> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('hp'), delta: Int }),
  z.object({ kind: z.literal('temp'), delta: Int }),
  z.object({ kind: z.literal('setTemp'), value: Int }),
  z.object({ kind: z.literal('maxHp'), value: Int }),
  z.object({ kind: z.literal('ac'), value: Int }),
  z.object({
    kind: z.literal('addCondition'),
    name: z.string().min(1).max(40),
    level: Int.optional(),
  }),
  z.object({ kind: z.literal('removeCondition'), id: z.string().min(1).max(64) }),
  z.object({ kind: z.literal('initiative'), value: Int }),
]);
const CreatureKindSchema = z.enum(['pc', 'npc']);
const ClientMessageSchema: z.ZodType<ClientMessage> = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), token: z.string().min(1).max(64).optional() }),
  z.object({
    type: z.literal('claim'),
    creatureKind: CreatureKindSchema,
    creatureId: z.string().min(1).max(64),
    label: z.string().max(40).optional(),
    pin: z.string().max(8).optional(),
  }),
  z.object({
    type: z.literal('intent'),
    creatureKind: z.enum(['pc', 'npc', 'summon']),
    creatureId: z.string().min(1).max(64),
    intent: IntentSchema,
  }),
  z.object({ type: z.literal('switch') }),
  z.object({ type: z.literal('undo') }),
  z.object({ type: z.literal('cancel') }),
  z.object({ type: z.literal('grab'), tokenId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('preview'),
    tokenId: z.string().min(1).max(64),
    x: z.number().finite(),
    y: z.number().finite(),
    from: z.object({ x: z.number().finite(), y: z.number().finite() }).optional(),
  }),
  z.object({ type: z.literal('hold'), tokenId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('drop'),
    tokenId: z.string().min(1).max(64),
    x: z.number().finite(),
    y: z.number().finite(),
    from: z.object({ x: z.number().finite(), y: z.number().finite() }),
  }),
  z.object({ type: z.literal('letGo'), tokenId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('releaseOne'),
    creatureKind: CreatureKindSchema,
    creatureId: z.string().min(1).max(64),
  }),
  z.object({
    type: z.literal('summon'),
    ownerKind: CreatureKindSchema,
    ownerId: z.string().min(1).max(64),
    optionKey: z.string().min(1).max(64),
    count: z.number().int().min(1).max(8),
    initiative: z.enum(['shared', 'own']),
    rounds: z.number().int().min(1).max(100).optional(),
    concentration: z.boolean(),
    persistent: z.boolean(),
  }),
  z.object({ type: z.literal('dismiss'), tokenId: z.string().min(1).max(64) }),
  z.object({ type: z.literal('keepSummon'), tokenId: z.string().min(1).max(64) }),
  z.object({
    type: z.literal('roll'),
    expression: z.string().min(1).max(TABLE_ROLL_MAX_LENGTH),
    for: z.string().trim().min(1).max(40).optional(),
    initiative: z
      .object({
        creatureKind: z.enum(['pc', 'npc', 'summon']),
        creatureId: z.string().min(1).max(64),
      })
      .optional(),
  }),
  // Checked like an intent (ADR 0071): every number in the range the PC card takes.
  z.object({
    type: z.literal('sheetOffer'),
    creatureId: z.string().min(1).max(64).optional(),
    label: z.string().max(40).optional(),
    offer: z.object({
      name: z.string().trim().min(1).max(80),
      numbers: TableNumbers,
      sheetUrl: SheetUrl.optional(),
      // HP and conditions changed away from a table (ADR 0090), held to what an intent may set.
      status: z
        .object({
          currentHp: z.number().int().min(0).max(999),
          tempHp: z.number().int().min(0).max(999),
          conditions: z
            .array(
              z
                .object({
                  name: z
                    .string()
                    .refine((n) => (CONDITION_NAMES as readonly string[]).includes(n)),
                  level: z.number().int().min(1).max(6).optional(),
                })
                .refine((c) => c.level === undefined || c.name === 'Exhaustion'),
            )
            .max(20),
        })
        .optional(),
    }),
  }),
  // A sheet to read on the PC card (ADR 0078): allowed past MESSAGE_BYTES, like a homebrew offer.
  z.object({
    type: z.literal('sheetShare'),
    creatureId: z.string().min(1).max(64),
    character: PlayerSheet.nullable(),
  }),
  // Send to your GM (ADR 0086): a player's homebrew record, checked as any record is.
  z.object({ type: z.literal('homebrewOffer'), record: CompendiumRecord }),
]);

/** The most homebrew offers held for the DM at once; the oldest go first. */
/** The most summons one device may have waiting for the DM's answer. */
const SUMMON_ASKS_PER_DEVICE = 5;
const HOMEBREW_OFFERS_MAX = 20;
/** A device sends homebrew at most this often; one sent sooner is dropped. */
const HOMEBREW_OFFER_MS = 1000;
/** Messages that may be larger than MESSAGE_BYTES, up to the socket's payload limit. */
const LARGE_MESSAGES: ReadonlySet<unknown> = new Set(['sheetShare', 'homebrewOffer']);

/** The most a message may hold (PLAYER-CONNECTOR.md), but for a shared sheet. */
const MESSAGE_BYTES = 16 * 1024;
/** A device shares its sheet at most this often; one sent sooner is dropped. */
const SHEET_SHARE_MS = 1000;

/** More than this many messages in a second from one browser are dropped (previews included). */
const MESSAGES_PER_SECOND = 30;
/** How often lapsed drag locks are swept. */
const LOCK_SWEEP_MS = 500;

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
};

const IMAGE_EXTS = new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif']);
const INTERFACE_POLL_MS = 10_000;
const HEARTBEAT_MS = 15_000;
const BROADCAST_DELAY_MS = 30;

interface Client {
  socket: WebSocket;
  deviceId: string | null;
  alive: boolean;
  /** The last state sent, so an unchanged view is not sent again. */
  last: string;
  /** Messages in the current second, for the rate limit. */
  window: { start: number; count: number };
  /** When this browser last shared a sheet (ADR 0078), for SHEET_SHARE_MS. */
  sheetSharedAt: number;
  /** When this browser last sent homebrew (ADR 0086), for HOMEBREW_OFFER_MS. */
  homebrewSentAt?: number;
}

/** A player's homebrew sent with Send to your GM (ADR 0086), held in memory for the DM. */
interface HomebrewOffer {
  requestId: string;
  deviceId: string;
  label: string;
  record: CompendiumRecord;
}

/** A sheet update waiting for the DM (ADR 0071), held in memory only. */
interface SheetOfferRequest {
  requestId: string;
  /** Null for a device that holds nothing yet asking for a new PC (ADR 0072). */
  deviceId: string | null;
  /** Null for a new PC. */
  pcId: string | null;
  offer: SheetOffer;
  /** The offer as text: the same offer again is answered as before. */
  key: string;
  /** A new PC's asker, and the name its device will carry. */
  client?: Client;
  label?: string;
}

/** A device waiting for the DM in Approval mode (held in memory only). */
interface ApprovalRequest {
  requestId: string;
  client: Client;
  kind: CreatureKind;
  id: string;
  label: string;
  creatureName: string;
  takeover: boolean;
  /** A summon waiting for the DM. */
  summon?: SummonRequest;
}

export interface TableHubOptions {
  config: AppConfigStore;
  session: LibrarySession;
  logger: Logger;
  icons: IconResources;
  /** The built player client (`out/web`). */
  webDir: string;
  /** This app's version, which the table tells players' Trifolds (ADR 0076). */
  appVersion?: string;
  onStatus(status: TableStatus): void;
  /** A checked player change for the console to apply. */
  onIntent(intent: TableIntentEvent): void;
  /** A player dragging or dropping a token. */
  onToken(event: TableTokenEvent): void;
  /** A player summoning, dismissing or keeping a summon. */
  onSummon(event: TableSummonEvent): void;
  /** A roll made at the table, for the DM's roll log. */
  onRoll?(roll: TableRoll): void;
  /** A sheet update accepted, by the DM or automatically, for the console to write (ADR 0071). */
  onSheet?(event: TableSheetEvent): void;
  /** A player's sheet for the PC card they hold, for the console to keep (ADR 0078). */
  onSheetShare?(event: TableSheetShareEvent): void;
  /**
   * Reads what the open campaign shares with its players (ADR 0060); `heldNpcIds` are the NPCs
   * some device holds now. Absent, nothing is shared.
   */
  shared?(heldNpcIds: ReadonlySet<string>): Promise<SharedContent>;
  /** Tests replace the network lookups. */
  addresses?: () => LanAddress[];
  mdns?: { start(): Promise<string>; announce(): void; stop(): Promise<void> } | null;
  /** Ports to try instead of the saved one and 80, 8130–8139 (the smoke test's own port). */
  ports?: number[];
}

/**
 * The table server (ADR 0043, docs/PLAYER-CONNECTOR.md): off until the DM starts it,
 * listening only on private LAN addresses. The console pushes a `TableSnapshot`; each browser
 * gets `viewFor` its device and nothing more. Devices and claims are kept in the campaign's
 * `players.json` through `PlayersStore`.
 */
export class TableHub {
  private state: TableStatus['state'] = 'off';
  private campaignId: string | null = null;
  private port: number | null = null;
  private addresses: LanAddress[] = [];
  /** Addresses the machine lists that would not take a listener, so their failure is logged once. */
  private unbindable = new Set<string>();
  private servers = new Map<string, { server: Server; listener: BoundListener }>();
  private wss: WebSocketServer | null = null;
  private clients = new Set<Client>();
  private players: PlayersStore | null = null;
  private snapshot: TableSnapshot | null = null;
  private mapImage: { sceneId: string; imageKey: string; jpeg: Buffer } | null = null;
  private localName: string | null = null;
  private mdns: TableHubOptions['mdns'];
  private anyConnected = false;
  private startedAt: string | null = null;
  private error: string | null = null;
  private timers: NodeJS.Timeout[] = [];
  private broadcastTimer: NodeJS.Timeout | null = null;
  private approvals: ApprovalRequest[] = [];
  private sheetOffers: SheetOfferRequest[] = [];
  private homebrewOffers: HomebrewOffer[] = [];
  /** New PCs accepted, waiting for the console to make their cards (ADR 0072). */
  private newPcs = new Map<string, SheetOfferRequest>();
  /** The DM's last answer for each PC this session, so a resent offer is answered at once. */
  private sheetAnswers = new Map<string, { key: string; accepted: boolean }>();
  /** The last sheet shared for each PC this session (ADR 0078), so a repeat is not written. */
  private sheetShares = new Map<string, string>();
  private pinTries = new Map<string, PinTries>();
  /** Switch character's undo: what each device released, until when. */
  private grace = new Map<string, { keys: Set<string>; until: number }>();
  private locks = new DragLocks();
  private lastPreview = new Map<string, number>();

  constructor(private readonly opts: TableHubOptions) {
    this.mdns = opts.mdns;
  }

  status(): TableStatus {
    const port = this.port;
    const on = this.state === 'on' && port !== null;
    const names = new Map(
      (this.snapshot?.creatures ?? []).map((c) => [`${c.kind}:${c.id}`, c.name] as const),
    );
    const online = new Set([...this.clients].map((c) => c.deviceId).filter(Boolean));
    const claims = this.players?.claims ?? [];
    const devices = (this.players?.devices ?? [])
      .map((d) => ({
        deviceId: d.deviceId,
        label: d.label,
        online: online.has(d.deviceId),
        lastSeen: d.lastSeen,
        claims: claims
          .filter((c) => c.deviceId === d.deviceId)
          .map((c) => ({
            kind: c.creatureKind,
            id: c.creatureId,
            name: names.get(`${c.creatureKind}:${c.creatureId}`) ?? 'Unknown',
          })),
      }))
      .filter((d) => d.claims.length || d.online);
    return {
      state: this.state,
      campaignId: this.campaignId,
      port,
      urls: on
        ? this.addresses.filter((a) => a.family === 'IPv4').map((a) => tableUrl(a.host, port))
        : [],
      localUrl: on && this.localName ? tableUrl(this.localName, port) : null,
      devices,
      connections: this.clients.size,
      sharedRecords: this.shared.records.length,
      anyConnected: this.anyConnected,
      startedAt: this.startedAt,
      error: this.error,
      reclaimMode: this.players?.reclaimMode ?? 'open',
      movement: this.players?.movement ?? { all: false, creatures: [] },
      approvals: this.approvals.map((a) => ({
        requestId: a.requestId,
        label: a.label,
        creatureName: a.creatureName,
        takeover: a.takeover,
        ...(a.summon
          ? {
              summon: {
                count: a.summon.count,
                name:
                  this.snapshot?.summonOptions?.find((o) => o.key === a.summon!.optionKey)?.name ??
                  'a creature',
              },
            }
          : {}),
      })),
      summoning: this.players?.summoning ?? { mode: 'on', cap: 8 },
      sheetOffers: this.sheetOffers.map((o) => ({
        requestId: o.requestId,
        label:
          o.label ||
          this.players?.devices.find((d) => d.deviceId === o.deviceId)?.label ||
          'A player',
        pcId: o.pcId,
        creatureName: o.pcId ? this.nameOf('pc', o.pcId) : o.offer.name,
        offer: o.offer,
      })),
      sheets: this.players?.sheets ?? { autoAccept: false },
      homebrewOffers: this.homebrewOffers.map((o) => ({
        requestId: o.requestId,
        label: o.label,
        record: o.record,
      })),
    };
  }

  private emit(): void {
    this.opts.onStatus(this.status());
    // A claim or a release changes which NPCs' stat blocks players may see.
    void this.refreshShared();
  }

  // ---------- shared content (ADR 0060) ----------

  private shared: SharedContent = NOTHING_SHARED;
  /** What the content was last read for; unchanged, it is not read again. */
  private sharedKey: string | null = null;
  private sharedRead: Promise<void> = Promise.resolve();

  /** Homebrew or a source changed in the Library: what is shared may have, so look again. */
  sharedChanged(): void {
    this.sharedKey = null;
    void this.refreshShared();
  }

  /**
   * Reads the shared content again when something it depends on changed, and tells every known
   * device when the result differs. The content itself goes out only over `/shared`, to a
   * device that proves it is known.
   */
  private refreshShared(): Promise<void> {
    const read = this.opts.shared;
    const snapshot = this.snapshot;
    if (!read || !snapshot || this.state !== 'on') return this.sharedRead;
    const held = (this.players?.claims ?? [])
      .filter((c) => c.creatureKind === 'npc')
      .map((c) => c.creatureId)
      .sort();
    const key = JSON.stringify([
      snapshot.sharedKey ?? '',
      (snapshot.summonOptions ?? []).map((o) => o.key),
      held,
    ]);
    if (key === this.sharedKey) return this.sharedRead;
    this.sharedKey = key;
    const campaignId = this.campaignId;
    this.sharedRead = this.sharedRead
      .then(() => read(new Set(held)))
      .then((content) => {
        if (this.campaignId !== campaignId || content.hash === this.shared.hash) return;
        this.shared = content;
        // The DM's Shared with players tab says how much players have now.
        this.opts.onStatus(this.status());
        this.opts.logger.info(
          `table server: sharing ${content.records.length} records with players`,
        );
        for (const c of this.clients) {
          if (c.deviceId) this.send(c, { type: 'shared', hash: content.hash });
        }
      })
      .catch((err: unknown) => {
        this.sharedKey = null;
        this.opts.logger.warn(`table server: could not read shared content: ${errorMessage(err)}`);
      });
    return this.sharedRead;
  }

  /**
   * `/shared`: the shared records, for a device the table knows. The device proves it with its
   * token, the same secret that holds its claim, so a browser that merely reached the page gets
   * nothing.
   */
  private serveShared(req: IncomingMessage, res: ServerResponse, headers: object): void {
    const auth = req.headers.authorization ?? '';
    const token = /^Bearer ([A-Za-z0-9_-]{1,64})$/.exec(auth)?.[1];
    const device = token ? this.players?.deviceForToken(token) : null;
    if (!device) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
      return;
    }
    const body = Buffer.from(
      JSON.stringify({ hash: this.shared.hash, records: this.shared.records }),
      'utf8',
    );
    res.writeHead(200, {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': body.length,
      'Cache-Control': 'no-store',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  async start(campaignId: string): Promise<TableStatus> {
    if (this.state !== 'off') {
      if (this.campaignId === campaignId) return this.status();
      await this.stop();
    }
    const { session, logger, config } = this.opts;
    const store = session.store;
    const campaigns = session.campaigns;
    if (!store || !campaigns) {
      this.error = 'Open a Library first.';
      this.emit();
      return this.status();
    }
    this.state = 'starting';
    this.campaignId = campaignId;
    this.error = null;
    this.anyConnected = false;
    this.emit();
    try {
      this.players = await PlayersStore.open(
        store,
        await campaigns.campaignDir(campaignId, 'players.json'),
        (message) => logger.warn(`table server: ${message}`),
      );
      this.wss = new WebSocketServer({ noServer: true, maxPayload: SHEET_SHARE_BYTES });
      this.addresses = (this.opts.addresses ?? lanAddresses)();
      const saved = config.get().tableServerPort;
      const bound = await listenOnFirstFreePort(
        this.addresses,
        this.opts.ports ?? portsToTry(saved),
        (host, port) => this.bind(host, port),
      );
      this.port = bound.port;
      // Only the addresses it listens on are offered to players (join links, QR code, mDNS).
      const listening = new Set(bound.listeners.map((l) => l.host));
      this.addresses = this.addresses.filter((a) => listening.has(a.host));
      if (bound.skipped.length) {
        logger.warn(`table server: could not listen on ${bound.skipped.join(', ')}`);
        bound.skipped.forEach((host) => this.unbindable.add(host));
      }
      if (!this.opts.ports && saved !== bound.port) {
        await config.update({ tableServerPort: bound.port });
        if (saved !== null) {
          this.error = `Port ${saved} was busy, so players join on port ${bound.port} now and will need to pick their characters again.`;
        }
      }
      this.state = 'on';
      this.startedAt = new Date().toISOString();
      logger.info(
        `table server on port ${bound.port}: ${this.addresses.map((a) => a.host).join(', ')}`,
      );
      this.timers.push(setInterval(() => void this.refreshInterfaces(), INTERFACE_POLL_MS));
      this.timers.push(setInterval(() => this.heartbeat(), HEARTBEAT_MS));
      this.timers.push(setInterval(() => this.sweepLocks(), LOCK_SWEEP_MS));
      this.emit();
      void this.startMdns();
    } catch (err) {
      logger.warn(`table server did not start: ${errorMessage(err)}`);
      const message = errorMessage(err);
      await this.stop();
      this.error = message;
      this.emit();
    }
    return this.status();
  }

  private async startMdns(): Promise<void> {
    if (this.mdns === undefined) {
      this.mdns = new MdnsResponder(
        () => this.addresses,
        // The table as a service, so a player's Trifold can list and find it (PLAYER-MODE.md).
        () =>
          this.state === 'on' && this.port !== null && this.campaignId
            ? {
                port: this.port,
                campaignId: this.campaignId,
                campaignName: this.snapshot?.campaignName ?? '',
                protocol: TABLE_PROTOCOL,
                ...(this.opts.appVersion ? { appVersion: this.opts.appVersion } : {}),
              }
            : null,
      );
    }
    const responder = this.mdns;
    if (!responder) return;
    try {
      const name = await responder.start();
      // Stopped, or started again, while the name was being probed: it is not this table's.
      if (this.mdns !== responder) return;
      this.localName = name;
      this.opts.logger.info(`table server: answering as ${this.localName}`);
    } catch (err) {
      if (this.mdns !== responder) return;
      this.localName = null;
      this.opts.logger.warn(`table server: no local name (${errorMessage(err)})`);
    }
    if (this.state === 'on') this.emit();
  }

  async stop(): Promise<TableStatus> {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = null;
    for (const c of this.clients) {
      this.send(c, { type: 'closed' });
      c.socket.close(1001, 'stopped');
    }
    this.clients.clear();
    this.wss?.close();
    this.wss = null;
    // Who was last seen is written before anything that can take long: a listener waits for
    // its sockets, and a phone that is asleep holds one open for half a minute, by which time
    // Trifold may have quit.
    if (this.players) {
      await this.players.save().catch((err: unknown) => {
        this.opts.logger.warn(`could not save players.json: ${errorMessage(err)}`);
      });
    }
    await Promise.all([...this.servers.values()].map(({ listener }) => listener.close()));
    this.servers.clear();
    this.unbindable.clear();
    if (this.mdns) await this.mdns.stop().catch(() => undefined);
    this.localName = null;
    const wasOn = this.state !== 'off';
    this.players = null;
    this.approvals = [];
    this.sheetOffers = [];
    this.homebrewOffers = [];
    this.sheetAnswers.clear();
    this.sheetShares.clear();
    this.newPcs.clear();
    this.pinTries.clear();
    this.grace.clear();
    this.locks.clear();
    this.lastPreview.clear();
    this.snapshot = null;
    this.shared = NOTHING_SHARED;
    this.sharedKey = null;
    this.mapImage = null;
    this.state = 'off';
    this.campaignId = null;
    this.port = null;
    this.startedAt = null;
    this.error = null;
    if (wasOn) this.opts.logger.info('table server stopped');
    this.emit();
    return this.status();
  }

  async release(target: TableReleaseTarget): Promise<TableStatus> {
    if (!this.players) return this.status();
    const holder =
      target === 'all' ? null : (this.players.claimOf(target.kind, target.id)?.deviceId ?? null);
    if (await this.players.release(target)) {
      if (target !== 'all' && target.kind === 'pc' && holder) {
        await this.releaseCompanions(target.id, holder);
      }
      if (holder) this.endDragsOf(holder);
      if (target === 'all') {
        for (const deviceId of new Set(this.locks.active(Date.now()).values())) {
          this.endDragsOf(deviceId);
        }
        this.locks.clear();
      }
      const what = target === 'all' ? 'every claim' : `${target.kind} ${target.id}`;
      this.opts.logger.info(`table server: DM released ${what}`);
      this.scheduleBroadcast();
    }
    this.emit();
    return this.status();
  }

  async setReclaimMode(mode: ReclaimMode): Promise<TableStatus> {
    if (this.players) {
      await this.players.setReclaimMode(mode);
      this.opts.logger.info(`table server: reclaim mode ${mode}`);
      this.scheduleBroadcast(0);
    }
    this.emit();
    return this.status();
  }

  /** Accept or Deny a device waiting in Approval mode. */
  async answer(requestId: string, accept: boolean): Promise<TableStatus> {
    const request = this.approvals.find((a) => a.requestId === requestId);
    this.approvals = this.approvals.filter((a) => a.requestId !== requestId);
    if (request?.summon) {
      if (accept) this.spawn(request.client, request.summon, true);
      else if (request.client.socket.readyState === request.client.socket.OPEN) {
        this.send(request.client, { type: 'error', message: 'The DM said no to that summon.' });
      }
    } else if (request && request.client.socket.readyState === request.client.socket.OPEN) {
      if (accept) {
        await this.grant(request.client, request.kind, request.id, request.label);
      } else {
        this.send(request.client, {
          type: 'error',
          message: `The DM kept ${request.creatureName} where it is.`,
        });
        this.opts.logger.info(`table server: DM denied ${request.kind} ${request.id}`);
      }
    }
    this.emit();
    return this.status();
  }

  push(snapshot: TableSnapshot): void {
    if (this.state !== 'on' || snapshot.campaignId !== this.campaignId) return;
    const namesChanged =
      JSON.stringify(this.snapshot?.creatures.map((c) => c.name)) !==
      JSON.stringify(snapshot.creatures.map((c) => c.name));
    const campaignNamed = this.snapshot?.campaignName !== snapshot.campaignName;
    this.snapshot = snapshot;
    this.scheduleBroadcast();
    void this.refreshShared();
    if (namesChanged) this.emit();
    // The advertised service carries the campaign's name: say it again when it is first known
    // or renamed.
    if (campaignNamed && this.localName) this.mdns?.announce();
  }

  setMapImage(sceneId: string, imageKey: string, jpeg: Uint8Array): void {
    if (this.state !== 'on') return;
    // Once per scene picture or fog change: what phones are sent, for a log that says why not.
    this.opts.logger.info(
      `table server: map image for scene ${sceneId}, ${Math.round(jpeg.byteLength / 1024)} KB`,
    );
    this.mapImage = { sceneId, imageKey, jpeg: Buffer.from(jpeg) };
    this.scheduleBroadcast();
  }

  // ---------- sockets ----------

  private bind(host: string, port: number): Promise<BoundListener> {
    return new Promise((resolveBind, reject) => {
      const server = createServer((req, res) => void this.handle(req, res));
      server.on('upgrade', (req, socket, head) => this.upgrade(req, socket, head));
      server.once('error', reject);
      server.listen({ host, port, exclusive: true }, () => {
        server.removeListener('error', reject);
        server.on('error', (err) =>
          this.opts.logger.warn(`table server ${host}: ${errorMessage(err)}`),
        );
        const listener: BoundListener = {
          host,
          close: () =>
            new Promise((done) => {
              server.closeAllConnections();
              server.close(() => done());
            }),
        };
        this.servers.set(host, { server, listener });
        resolveBind(listener);
      });
    });
  }

  /** Listeners follow the machine's addresses as DHCP or Wi-Fi changes them. */
  private async refreshInterfaces(): Promise<void> {
    if (this.state !== 'on' || this.port === null) return;
    const next = (this.opts.addresses ?? lanAddresses)();
    const want = new Set(next.map((a) => a.host));
    let changed = false;
    for (const [host, { listener }] of this.servers) {
      if (!want.has(host)) {
        await listener.close();
        this.servers.delete(host);
        changed = true;
      }
    }
    for (const a of next) {
      if (this.servers.has(a.host)) continue;
      try {
        await this.bind(a.host, this.port);
        this.unbindable.delete(a.host);
        changed = true;
      } catch (err) {
        // Tried again at every poll, so an address that comes good is picked up; logged once.
        if (!this.unbindable.has(a.host)) {
          this.unbindable.add(a.host);
          this.opts.logger.warn(
            `table server: could not listen on ${a.host}: ${errorMessage(err)}`,
          );
        }
      }
    }
    const listening = new Set(this.servers.keys());
    this.addresses = next.filter((a) => listening.has(a.host));
    if (changed) {
      this.mdns?.announce();
      this.emit();
    }
  }

  private hosts(): string[] {
    return [
      ...this.addresses.map((a) => a.host.replace(/%.*$/, '')),
      ...(this.localName ? [this.localName] : []),
    ];
  }

  /** The private-address and Host checks every request and upgrade passes. */
  private allowed(req: IncomingMessage): boolean {
    const remote = req.socket.remoteAddress ?? '';
    if (!isPrivateAddress(remote)) return false;
    return this.port !== null && hostAllowed(req.headers.host, this.hosts(), this.port);
  }

  private upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const origin = req.headers.origin;
    const port = this.port;
    const sameOrigin =
      !!origin &&
      port !== null &&
      this.hosts().some((h) => origin.toLowerCase() === tableUrl(h, port).toLowerCase());
    if (!this.wss || !this.allowed(req) || !sameOrigin || requestPath(req.url) !== '/ws') {
      this.opts.logger.warn(`table server: refused a connection from ${req.socket.remoteAddress}`);
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => this.connect(ws));
  }

  private connect(socket: WebSocket): void {
    const client: Client = {
      socket,
      deviceId: null,
      alive: true,
      last: '',
      window: { start: Date.now(), count: 0 },
      sheetSharedAt: 0,
    };
    this.clients.add(client);
    this.anyConnected = true;
    socket.on('pong', () => (client.alive = true));
    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      void this.receive(client, String(data));
    });
    socket.on('close', () => {
      this.clients.delete(client);
      this.approvals = this.approvals.filter((a) => a.client !== client);
      // A new PC asked for by this browser has nobody to go to now (ADR 0072).
      this.sheetOffers = this.sheetOffers.filter((o) => o.client !== client);
      if (client.deviceId) this.players?.touch(client.deviceId);
      // A drag dies with its page (when no other page of that device is open).
      if (client.deviceId && !this.clientsOf(client.deviceId).length) {
        this.endDragsOf(client.deviceId);
      }
      this.emit();
    });
    socket.on('error', () => undefined);
    if (this.campaignId) {
      this.send(client, {
        type: 'campaign',
        campaignId: this.campaignId,
        campaignName: this.snapshot?.campaignName ?? '',
        now: Date.now(),
        protocol: TABLE_PROTOCOL,
        ...(this.opts.appVersion ? { appVersion: this.opts.appVersion } : {}),
        ...(this.snapshot?.rules ? { rules: this.snapshot.rules } : {}),
      });
    }
    this.emit();
  }

  private heartbeat(): void {
    for (const c of this.clients) {
      if (!c.alive) {
        c.socket.terminate();
        continue;
      }
      c.alive = false;
      c.socket.ping();
    }
  }

  private async receive(client: Client, text: string): Promise<void> {
    const now = Date.now();
    if (now - client.window.start >= 1000) client.window = { start: now, count: 0 };
    client.window.count += 1;
    if (client.window.count > MESSAGES_PER_SECOND) return;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return this.reject(client, 'bad message');
    }
    // Only a shared sheet (ADR 0078) or homebrew (ADR 0086) may be larger than a message.
    if (
      Buffer.byteLength(text) > MESSAGE_BYTES &&
      !LARGE_MESSAGES.has((raw as { type?: unknown } | null)?.type)
    ) {
      return this.reject(client, 'bad message');
    }
    const parsed = ClientMessageSchema.safeParse(raw);
    if (!parsed.success) return this.reject(client, 'bad message');
    const msg = parsed.data;
    const players = this.players;
    if (!players) return;
    if (msg.type === 'hello') {
      const device = msg.token ? players.deviceForToken(msg.token) : null;
      client.deviceId = device?.deviceId ?? null;
      if (device) players.touch(device.deviceId);
      client.last = '';
      this.sendState(client);
      // A known device learns what is shared now; one that holds something else fetches it.
      if (device) this.send(client, { type: 'shared', hash: this.shared.hash });
      this.emit();
      return;
    }
    switch (msg.type) {
      case 'claim':
        return this.claim(client, msg.creatureKind, msg.creatureId, msg.label ?? '', msg.pin);
      case 'intent':
        return this.intent(client, msg.creatureKind, msg.creatureId, msg.intent);
      case 'switch':
        return this.switchCharacter(client);
      case 'undo':
        return this.undo(client);
      case 'cancel':
        // The claim being waited for; a summon this device asked for stays with the DM.
        this.approvals = this.approvals.filter((r) => r.client !== client || !!r.summon);
        this.sheetOffers = this.sheetOffers.filter((o) => o.client !== client);
        this.emit();
        return;
      case 'grab':
        return this.grab(client, msg.tokenId);
      case 'preview':
        return this.preview(client, msg.tokenId, msg.x, msg.y, msg.from);
      case 'hold':
        return this.hold(client, msg.tokenId);
      case 'drop':
        return this.drop(client, msg.tokenId, { x: msg.x, y: msg.y }, msg.from);
      case 'letGo':
        return this.letGo(client, msg.tokenId);
      case 'releaseOne':
        return this.releaseOne(client, msg.creatureKind, msg.creatureId);
      case 'summon': {
        const { type: _type, ...request } = msg;
        return this.spawn(client, request, false);
      }
      case 'dismiss':
      case 'keepSummon':
        return this.summonAction(client, msg.type === 'dismiss' ? 'dismiss' : 'keep', msg.tokenId);
      case 'roll':
        return this.roll(client, msg.expression, msg.for, msg.initiative);
      case 'sheetOffer':
        return msg.creatureId
          ? this.sheetOffer(client, msg.creatureId, msg.offer)
          : this.newPcOffer(client, msg.offer, msg.label ?? '');
      case 'sheetShare':
        return this.sheetShare(client, msg.creatureId, msg.character);
      case 'homebrewOffer':
        return this.homebrewOffer(client, msg.record);
    }
  }

  // ---------- Send to your GM (ADR 0086) ----------

  /**
   * A player's homebrew record, for the DM to read on Shared sources and accept or decline. Only
   * from a known device, never a creature, at most once a second; sending the same record again
   * replaces the copy waiting. Nothing is written until the DM accepts it, in the console.
   */
  private homebrewOffer(client: Client, record: CompendiumRecord): void {
    if (!client.deviceId) return this.reject(client, 'Join the table to send your GM homebrew.');
    if (record.kind === 'monster' || record.sourceId !== 'homebrew') {
      return this.reject(client, 'Only homebrew records that aren’t creatures can be sent.');
    }
    const now = Date.now();
    if (now - (client.homebrewSentAt ?? 0) < HOMEBREW_OFFER_MS) return;
    client.homebrewSentAt = now;
    const deviceId = client.deviceId;
    this.homebrewOffers = [
      ...this.homebrewOffers.filter((o) => !(o.deviceId === deviceId && o.record.id === record.id)),
      {
        requestId: ulid(),
        deviceId,
        label: this.device(client)?.label || 'A player',
        record,
      },
    ].slice(-HOMEBREW_OFFERS_MAX);
    this.opts.logger.info(`table server: homebrew ${record.kind} sent to the GM`);
    this.emit();
  }

  /** The DM answered a homebrew offer; the console saved an accepted one already. */
  async answerHomebrew(requestId: string, accept: boolean): Promise<TableStatus> {
    const offer = this.homebrewOffers.find((o) => o.requestId === requestId);
    this.homebrewOffers = this.homebrewOffers.filter((o) => o.requestId !== requestId);
    if (offer) {
      this.opts.logger.info(
        `table server: homebrew ${offer.record.kind} ${accept ? 'accepted' : 'declined'}`,
      );
    }
    this.emit();
    return this.status();
  }

  /**
   * A player's sheet for the PC card their device holds (ADR 0078): kept on the card to read,
   * changing nothing on it, so it never waits for the DM. Only from the device holding that PC,
   * at most once a second, and only when it differs from the last one shared for that PC.
   */
  private sheetShare(client: Client, pcId: string, character: PlayerSheet | null): void {
    const players = this.players!;
    if (!this.snapshot?.creatures.some((c) => c.kind === 'pc' && c.id === pcId)) return;
    const held = players.claimOf('pc', pcId);
    if (!client.deviceId || !held || held.deviceId !== client.deviceId) {
      return this.reject(client, 'That character isn’t yours on this device.');
    }
    const now = Date.now();
    if (now - client.sheetSharedAt < SHEET_SHARE_MS) return;
    client.sheetSharedAt = now;
    const key = JSON.stringify(character);
    if (this.sheetShares.get(pcId) === key) return;
    this.sheetShares.set(pcId, key);
    this.opts.onSheetShare?.({
      deviceLabel: this.device(client)?.label || 'A player',
      pcId,
      character,
    });
    this.opts.logger.info(
      `table server: sheet ${character ? 'shared' : 'unshared'} for pc ${pcId}`,
    );
  }

  // ---------- sheet updates (ADR 0071) ----------

  /**
   * A player's linked character offers new numbers for the PC card it holds: checked like an
   * intent (the device holds that PC; the numbers were checked on arrival), then held for the DM,
   * or written at once when the campaign accepts sheet updates automatically.
   */
  private sheetOffer(client: Client, pcId: string, offer: SheetOffer): void {
    const players = this.players!;
    if (!this.snapshot?.creatures.some((c) => c.kind === 'pc' && c.id === pcId)) {
      return this.reject(client, 'That character isn’t on the table right now.');
    }
    const held = players.claimOf('pc', pcId);
    if (!client.deviceId || !held || held.deviceId !== client.deviceId) {
      return this.reject(client, 'That character isn’t yours on this device.');
    }
    const key = JSON.stringify(offer);
    const before = this.sheetAnswers.get(pcId);
    if (before?.key === key) {
      return this.send(client, { type: 'sheetAnswer', accepted: before.accepted });
    }
    const request: SheetOfferRequest = {
      requestId: ulid(),
      deviceId: client.deviceId,
      pcId,
      offer,
      key,
    };
    if (players.sheets.autoAccept) {
      this.settleSheet(request, true);
    } else {
      this.sheetOffers = [...this.sheetOffers.filter((o) => o.pcId !== pcId), request];
      this.opts.logger.info(`table server: sheet update offered for pc ${pcId}`);
    }
    this.emit();
  }

  /**
   * New PC from player sheet (ADR 0072): a device holding nothing asks the DM to add its
   * player's character. It always waits for the DM, whatever Accept sheet updates
   * automatically says: a new card is the DM's to make.
   */
  private newPcOffer(client: Client, offer: SheetOffer, label: string): void {
    const holds = (this.players?.claims ?? []).some(
      (c) => !!client.deviceId && c.deviceId === client.deviceId,
    );
    if (holds) return this.reject(client, 'You already have a character at this table.');
    this.sheetOffers = [
      ...this.sheetOffers.filter((o) => o.client !== client),
      {
        requestId: ulid(),
        deviceId: client.deviceId,
        pcId: null,
        offer,
        key: JSON.stringify(offer),
        client,
        label: label.trim() || this.device(client)?.label || '',
      },
    ];
    this.send(client, { type: 'waiting', creatureName: offer.name });
    this.opts.logger.info('table server: a player asked for a new PC from their sheet');
    this.emit();
  }

  /** The console made the card a player asked for: it goes to that device as a claim. */
  async grantNewPc(requestId: string, pcId: string): Promise<TableStatus> {
    const request = this.newPcs.get(requestId);
    this.newPcs.delete(requestId);
    const client = request?.client;
    if (request && client && client.socket.readyState === client.socket.OPEN) {
      await this.grant(client, 'pc', pcId, request.label ?? '');
      // The device will offer the same numbers for its new PC: they are already on the card.
      this.sheetAnswers.set(pcId, { key: request.key, accepted: true });
      this.send(client, { type: 'sheetAnswer', accepted: true });
    }
    this.emit();
    return this.status();
  }

  /** Accept or Dismiss a sheet update. */
  async answerSheet(requestId: string, accept: boolean): Promise<TableStatus> {
    const request = this.sheetOffers.find((o) => o.requestId === requestId);
    this.sheetOffers = this.sheetOffers.filter((o) => o.requestId !== requestId);
    if (request) this.settleSheet(request, accept);
    this.emit();
    return this.status();
  }

  async setSheetAutoAccept(on: boolean): Promise<TableStatus> {
    if (this.players) {
      await this.players.setSheetAutoAccept(on);
      this.opts.logger.info(
        `table server: sheet updates ${on ? 'accepted automatically' : 'asked'}`,
      );
    }
    this.emit();
    return this.status();
  }

  /** Writes an accepted update through the console, and tells the device either way. */
  private settleSheet(request: SheetOfferRequest, accepted: boolean): void {
    if (!request.pcId) {
      // A new PC: the console makes the card, then hands it back (grantNewPc).
      const client = request.client;
      if (accepted) {
        this.newPcs.set(request.requestId, request);
        this.opts.onSheet?.({
          deviceLabel: request.label || 'A player',
          pcId: null,
          offer: request.offer,
          requestId: request.requestId,
        });
      } else if (client && client.socket.readyState === client.socket.OPEN) {
        this.send(client, {
          type: 'error',
          message: `The DM didn’t add ${request.offer.name} as a new character.`,
        });
      }
      this.opts.logger.info(`table server: new PC ${accepted ? 'accepted' : 'dismissed'}`);
      return;
    }
    this.sheetAnswers.set(request.pcId, { key: request.key, accepted });
    if (accepted) {
      this.opts.onSheet?.({
        deviceLabel:
          this.players?.devices.find((d) => d.deviceId === request.deviceId)?.label || 'A player',
        pcId: request.pcId,
        offer: request.offer,
      });
    }
    this.opts.logger.info(
      `table server: sheet update for pc ${request.pcId} ${accepted ? 'accepted' : 'dismissed'}`,
    );
    for (const c of this.clients) {
      if (c.deviceId === request.deviceId) this.send(c, { type: 'sheetAnswer', accepted });
    }
  }

  private device(client: Client): PlayerDevice | null {
    return client.deviceId
      ? (this.players?.devices.find((d) => d.deviceId === client.deviceId) ?? null)
      : null;
  }

  private online(): Set<string> {
    return new Set([...this.clients].map((c) => c.deviceId).filter((d): d is string => !!d));
  }

  private nameOf(kind: CreatureKind, id: string): string {
    return this.snapshot?.creatures.find((c) => c.kind === kind && c.id === id)?.name ?? id;
  }

  /**
   * A tap in the picker: a first claim, a reclaim or a takeover, decided by
   * `decideClaim` through the campaign's reclaim mode.
   */
  private async claim(
    client: Client,
    kind: CreatureKind,
    id: string,
    label: string,
    pin: string | undefined,
  ): Promise<void> {
    const players = this.players!;
    const creature = this.snapshot?.creatures.find((c) => c.kind === kind && c.id === id);
    if (!creature) return this.reject(client, 'That character can’t be picked right now.');
    const key = `${kind}:${id}`;
    const held = players.claimOf(kind, id);
    const now = Date.now();
    const grace = this.grace.get(client.deviceId ?? '');
    const outcome = decideClaim({
      mode: players.reclaimMode,
      offered: creature.claimable,
      held: !!held,
      heldByAsker: !!held && held.deviceId === client.deviceId,
      grace: !!grace && grace.until > now && grace.keys.has(key),
      pin,
      hasPin: !!held?.pinHash,
      pinMatches: (p) => !!held?.pinHash && pinMatches(p, held.pinHash),
      locked: pinLocked(this.pinTries.get(key), now),
    });
    switch (outcome) {
      case 'own':
        return this.sendState(client);
      case 'notOffered':
        return this.reject(client, 'That character can’t be picked right now.');
      case 'pinNeeded':
        return this.reject(client, held ? 'Enter the 4-digit PIN.' : 'Choose a 4-digit PIN.');
      case 'pinWrong': {
        const tries = afterWrongPin(this.pinTries.get(key), now);
        this.pinTries.set(key, tries);
        return this.reject(
          client,
          pinLocked(tries, now) ? 'Too many wrong PINs. Wait a minute.' : 'That PIN is not right.',
        );
      }
      case 'locked':
        return this.reject(client, 'Too many wrong PINs. Wait a minute.');
      case 'approval':
        this.approvals = [
          // A new claim replaces this device's earlier one, not a summon it asked for.
          ...this.approvals.filter((r) => r.client !== client || !!r.summon),
          {
            requestId: ulid(),
            client,
            kind,
            id,
            label: label.trim() || this.device(client)?.label || 'A device',
            creatureName: creature.name,
            takeover: !!held && this.online().has(held.deviceId),
          },
        ];
        this.send(client, { type: 'waiting', creatureName: creature.name });
        this.opts.logger.info(`table server: asked the DM for ${kind} ${id}`);
        this.emit();
        return;
      case 'grant':
        this.pinTries.delete(key);
        return this.grant(
          client,
          kind,
          id,
          label,
          !held && players.reclaimMode === 'pin' ? pin : undefined,
        );
    }
  }

  /** Gives a creature to a client's device, moving it from any device that held it. */
  private async grant(
    client: Client,
    kind: CreatureKind,
    id: string,
    label: string,
    pin?: string,
  ): Promise<void> {
    const players = this.players;
    if (!players) return;
    const name = this.nameOf(kind, id);
    try {
      const { device, token, from } = await players.claim(
        kind,
        id,
        this.device(client),
        label,
        new Date(),
        { ...(pin ? { pin } : {}), takeOver: true },
      );
      client.deviceId = device.deviceId;
      if (kind === 'pc') await this.companionsFollow(id, device.deviceId, from);
      if (token && this.campaignId) {
        this.send(client, { type: 'token', token, campaignId: this.campaignId });
      }
      if (from && from !== device.deviceId) {
        this.endDragsOf(from);
        for (const c of this.clients) {
          if (c.deviceId === from) {
            this.send(c, { type: 'error', message: `${name} was picked up on another device.` });
          }
        }
      }
      this.grace.delete(device.deviceId);
      this.opts.logger.info(
        `table server: ${device.label || device.deviceId} ${from ? 'took' : 'claimed'} ${kind} ${id}`,
      );
    } catch (err) {
      this.opts.logger.warn(`table server: claim failed: ${errorMessage(err)}`);
      return this.reject(client, 'Could not save that. Try again.');
    }
    this.scheduleBroadcast(0);
    this.emit();
  }

  /** A player's change: checked here, applied by the console. */
  private intent(client: Client, kind: AnyCreatureKind, id: string, intent: TableIntent): void {
    const creature = this.snapshot?.creatures.find((c) => c.kind === kind && c.id === id);
    if (!creature) return this.reject(client, 'That character isn’t on the table right now.');
    // A summon answers to whoever holds its owner.
    const owner = controller(creature);
    const held = this.players?.claimOf(owner.kind, owner.id);
    if (!held || held.deviceId !== client.deviceId) {
      return this.reject(client, 'That character isn’t yours on this device.');
    }
    const problem = intentProblem(intent, creature);
    if (problem) return this.reject(client, problem);
    this.opts.onIntent({
      deviceLabel: this.device(client)?.label || 'A player',
      creatureKind: kind,
      creatureId: id,
      intent,
    });
  }

  // ---------- table rolls ----------

  private rollSeq = 0;

  /**
   * A Table roll (ADR 0059): a player holding a character asks, the roll is made here on the
   * DM's machine, and the result goes to the DM's roll log and to every device at the table
   * that holds a creature. It is named for the player's character. Nothing is kept: a device
   * that connects later sees rolls from then on.
   */
  private roll(
    client: Client,
    expression: string,
    what?: string,
    initiative?: { creatureKind: AnyCreatureKind; creatureId: string },
  ): void {
    const claims = (this.players?.claims ?? []).filter((c) => c.deviceId === client.deviceId);
    if (!client.deviceId || claims.length === 0) {
      return this.reject(client, 'Pick a character before rolling at the table.');
    }
    const made = rollForTable(expression);
    if (!made.ok) return this.reject(client, made.problem);
    // The player's own character names the roll; a companion only when that is all they hold.
    const held = claims.find((c) => c.creatureKind === 'pc') ?? claims[0]!;
    const by =
      this.snapshot?.creatures.find((c) => c.kind === held.creatureKind && c.id === held.creatureId)
        ?.name ??
      this.device(client)?.label ??
      'A player';
    const at = Date.now();
    const roll: TableRoll = {
      id: `table-${at}-${++this.rollSeq}`,
      at,
      by,
      ...made.roll,
      // A roll from a sheet says what it was (ADR 0075): "Stealth check: 1d20+7".
      ...(what ? { label: `${what}: ${made.roll.label}` } : {}),
    };
    const holding = new Set((this.players?.claims ?? []).map((c) => c.deviceId));
    for (const c of this.clients) {
      if (c.deviceId && holding.has(c.deviceId)) this.send(c, { type: 'rolled', roll });
    }
    this.opts.onRoll?.(roll);
    // An initiative roll enters its total, with the same checks as the initiative box.
    if (initiative) {
      this.intent(client, initiative.creatureKind, initiative.creatureId, {
        kind: 'initiative',
        value: made.roll.total,
      });
    }
  }

  // ---------- movement ----------

  /** Token id → who is dragging it, for the phones' "moving" mark. */
  private draggingNow(): Map<string, { deviceId: string; label: string }> {
    const out = new Map<string, { deviceId: string; label: string }>();
    for (const [tokenId, deviceId] of this.locks.active(Date.now())) {
      const label = this.players?.devices.find((d) => d.deviceId === deviceId)?.label;
      out.set(tokenId, { deviceId, label: label || 'Another player' });
    }
    return out;
  }

  private clientsOf(deviceId: string): Client[] {
    return [...this.clients].filter((c) => c.deviceId === deviceId);
  }

  /** Ends a drag without moving the token, telling its phone why and the console to forget it. */
  private endDrag(tokenId: string, deviceId: string, reason: string): void {
    for (const c of this.clientsOf(deviceId)) this.send(c, { type: 'dragEnded', tokenId, reason });
    this.lastPreview.delete(tokenId);
    this.opts.onToken({ kind: 'previewEnd', tokenId });
    this.scheduleBroadcast();
  }

  /** The token a device may drag, or why not. */
  private movable(client: Client, tokenId: string): { token: TableToken } | { problem: string } {
    const scene = this.snapshot?.scene;
    const token = scene?.tokens.find((t) => t.id === tokenId);
    const ref = token?.creature;
    const creature = ref
      ? this.snapshot?.creatures.find((c) => c.kind === ref.kind && c.id === ref.id)
      : undefined;
    if (!scene || !token || !creature) return { problem: 'That token isn’t on the map.' };
    const owner = controller(creature);
    const held = this.players?.claimOf(owner.kind, owner.id);
    if (!held || held.deviceId !== client.deviceId) return { problem: 'That token isn’t yours.' };
    if (token.hidden) return { problem: 'That token is hidden.' };
    if (movementLocked(this.players!.movement, owner.kind, owner.id)) {
      return { problem: 'Movement locked by the DM.' };
    }
    return { token };
  }

  private grab(client: Client, tokenId: string): void {
    const ok = this.movable(client, tokenId);
    if ('problem' in ok) {
      return this.send(client, { type: 'dragEnded', tokenId, reason: ok.problem });
    }
    if (!this.locks.grant(tokenId, client.deviceId!, Date.now())) {
      return this.send(client, {
        type: 'dragEnded',
        tokenId,
        reason: 'Someone else is moving it.',
      });
    }
    this.send(client, { type: 'grabbed', tokenId });
    this.scheduleBroadcast();
  }

  private preview(
    client: Client,
    tokenId: string,
    x: number,
    y: number,
    from?: { x: number; y: number },
  ): void {
    const now = Date.now();
    if (!client.deviceId || !this.locks.refresh(tokenId, client.deviceId, now)) return;
    const last = this.lastPreview.get(tokenId) ?? 0;
    if (now - last < 1000 / PREVIEWS_PER_SECOND) return;
    this.lastPreview.set(tokenId, now);
    this.opts.onToken({
      kind: 'preview',
      tokenId,
      x,
      y,
      deviceLabel: this.device(client)?.label || 'A player',
      ...(from ? { from } : {}),
    });
  }

  private drop(
    client: Client,
    tokenId: string,
    to: { x: number; y: number },
    from: { x: number; y: number },
  ): void {
    const deviceId = client.deviceId;
    if (!deviceId) return;
    // A lock that lapsed while the phone slept or reconnected is taken back here, so a planned
    // move still lands; only another device's drag refuses it.
    if (!this.locks.grant(tokenId, deviceId, Date.now())) {
      return this.send(client, {
        type: 'dragEnded',
        tokenId,
        reason: 'Someone else is moving it.',
      });
    }
    this.locks.release(tokenId);
    const ok = this.movable(client, tokenId);
    const scene = this.snapshot?.scene;
    const target = snapToCell(to);
    const problem =
      'problem' in ok ? ok.problem : scene ? dropProblem(scene, ok.token, target, from) : 'No map.';
    if (problem) {
      this.opts.logger.info(`table server: refused a drop of ${tokenId} (${problem})`);
      return this.endDrag(tokenId, deviceId, problem);
    }
    this.lastPreview.delete(tokenId);
    this.opts.onToken({
      kind: 'move',
      tokenId,
      x: target.x,
      y: target.y,
      deviceLabel: this.device(client)?.label || 'A player',
    });
    this.scheduleBroadcast();
  }

  /**
   * The phone's heartbeat while a move waits for Done. A lock that lapsed (the phone slept, or
   * its page reconnected) is granted again when the token is still free and still theirs.
   */
  private hold(client: Client, tokenId: string): void {
    const deviceId = client.deviceId;
    if (!deviceId) return;
    const now = Date.now();
    if (this.locks.refresh(tokenId, deviceId, now)) return;
    if (this.locks.holder(tokenId, now)) return;
    if ('problem' in this.movable(client, tokenId)) return;
    if (this.locks.grant(tokenId, deviceId, now)) this.scheduleBroadcast();
  }

  private letGo(client: Client, tokenId: string): void {
    if (!client.deviceId || this.locks.holder(tokenId, Date.now()) !== client.deviceId) return;
    this.locks.release(tokenId);
    this.lastPreview.delete(tokenId);
    this.opts.onToken({ kind: 'previewEnd', tokenId });
    this.scheduleBroadcast();
  }

  private sweepLocks(): void {
    // The phone is not told: its plan stays, and its next hold or Done takes the lock back.
    for (const { tokenId } of this.locks.sweep(Date.now())) {
      this.lastPreview.delete(tokenId);
      this.opts.onToken({ kind: 'previewEnd', tokenId });
      this.scheduleBroadcast();
    }
  }

  /** The DM grabbed a token: a player's drag on it ends at once (DM priority). */
  dmGrab(tokenId: string): void {
    const holder = this.locks.release(tokenId);
    if (!holder) return;
    const token = this.snapshot?.scene?.tokens.find((t) => t.id === tokenId);
    this.endDrag(tokenId, holder, `The DM moved ${token?.label ?? 'it'}.`);
  }

  async setMovementLock(
    target: 'all' | { kind: CreatureKind; id: string },
    locked: boolean,
  ): Promise<TableStatus> {
    if (this.players) {
      await this.players.setMovementLock(
        target === 'all' ? 'all' : creatureKey(target.kind, target.id),
        locked,
      );
      if (locked) {
        // Drags already going on stop with the lock.
        for (const [tokenId, deviceId] of this.locks.active(Date.now())) {
          const ref = this.snapshot?.scene?.tokens.find((t) => t.id === tokenId)?.creature;
          const found = ref
            ? this.snapshot?.creatures.find((x) => x.kind === ref.kind && x.id === ref.id)
            : undefined;
          const c = found ? controller(found) : null;
          if (c && movementLocked(this.players.movement, c.kind, c.id)) {
            this.locks.release(tokenId);
            this.endDrag(tokenId, deviceId, 'Movement locked by the DM.');
          }
        }
      }
      this.opts.logger.info(
        `table server: movement ${locked ? 'locked' : 'unlocked'} for ${target === 'all' ? 'everyone' : `${target.kind} ${target.id}`}`,
      );
      this.scheduleBroadcast(0);
    }
    this.emit();
    return this.status();
  }

  // ---------- companions and Give to… ----------

  /** A PC's companions follow it to a device, unless another device holds them. */
  private async companionsFollow(pcId: string, deviceId: string, from: string | null) {
    const players = this.players;
    if (!players || !this.snapshot) return;
    const device = players.devices.find((d) => d.deviceId === deviceId) ?? null;
    for (const c of companionsOf(this.snapshot.creatures, pcId)) {
      const held = players.claimOf(c.kind, c.id);
      if (held && held.deviceId !== from) continue;
      if (held?.deviceId === deviceId) continue;
      await players.claim(c.kind, c.id, device, '', new Date(), { takeOver: true });
    }
  }

  /** Releasing a PC releases the companions the same device holds. */
  private async releaseCompanions(pcId: string, deviceId: string | null) {
    const players = this.players;
    if (!players || !this.snapshot) return;
    for (const c of companionsOf(this.snapshot.creatures, pcId)) {
      const held = players.claimOf(c.kind, c.id);
      if (held && (deviceId === null || held.deviceId === deviceId)) {
        await players.release({ kind: c.kind, id: c.id });
      }
    }
  }

  /** A companion's chip Release: that creature alone. */
  /**
   * Ends every drag a device holds and tells the console, so no move ghost or ruler stays on the
   * map after the lock is gone: whenever a device loses a creature or its last page.
   */
  private endDragsOf(deviceId: string): void {
    for (const tokenId of this.locks.releaseDevice(deviceId)) {
      this.lastPreview.delete(tokenId);
      this.opts.onToken({ kind: 'previewEnd', tokenId });
    }
  }

  private async releaseOne(client: Client, kind: CreatureKind, id: string): Promise<void> {
    const held = this.players?.claimOf(kind, id);
    if (!held || held.deviceId !== client.deviceId) return;
    await this.players!.release({ kind, id });
    this.endDragsOf(client.deviceId!);
    this.scheduleBroadcast(0);
    this.emit();
  }

  /** Give to…: the DM hands a PC or NPC to a connected device. */
  async give(target: { kind: CreatureKind; id: string }, deviceId: string): Promise<TableStatus> {
    const players = this.players;
    const device = players?.devices.find((d) => d.deviceId === deviceId);
    if (!players || !device) return this.status();
    const before = players.claimOf(target.kind, target.id)?.deviceId ?? null;
    const { from } = await players.claim(target.kind, target.id, device, '', new Date(), {
      takeOver: true,
    });
    if (target.kind === 'pc') await this.companionsFollow(target.id, deviceId, before);
    const name = this.nameOf(target.kind, target.id);
    if (from && from !== deviceId) {
      for (const c of this.clientsOf(from)) {
        this.send(c, { type: 'error', message: `The DM gave ${name} to another device.` });
      }
    }
    this.opts.logger.info(`table server: DM gave ${target.kind} ${target.id} to ${deviceId}`);
    this.scheduleBroadcast(0);
    this.emit();
    return this.status();
  }

  // ---------- summoning ----------

  async setSummoning(summoning: {
    mode: 'on' | 'approval' | 'off';
    cap: number;
  }): Promise<TableStatus> {
    if (this.players) {
      await this.players.setSummoning(summoning);
      this.opts.logger.info(`table server: summoning ${summoning.mode}, cap ${summoning.cap}`);
      this.scheduleBroadcast(0);
    }
    this.emit();
    return this.status();
  }

  /**
   * A summon from a phone: checked here (summoning on, the owner held by this device, the
   * creature on the DM's list, a map with the owner on it, the cap), then asked of the DM in
   * Approval mode, else handed to the console to place.
   */
  private spawn(client: Client, request: SummonRequest, approved: boolean): void {
    const players = this.players;
    const snapshot = this.snapshot;
    if (!players || !snapshot) return;
    const held = players.claimOf(request.ownerKind, request.ownerId);
    const ownerOnMap = !!snapshot.scene?.tokens.some(
      (t) =>
        t.creature?.kind === request.ownerKind && t.creature.id === request.ownerId && !t.hidden,
    );
    const inPlay = snapshot.creatures.filter(
      (c) => c.summon?.owner.kind === request.ownerKind && c.summon.owner.id === request.ownerId,
    ).length;
    const option = snapshot.summonOptions?.find((o) => o.key === request.optionKey);
    const problem =
      summonProblem({
        mode: players.summoning.mode,
        request,
        ownerHeld: !!held && held.deviceId === client.deviceId,
        optionExists: !!option,
        hasMap: !!snapshot.scene,
        inPlay,
        cap: players.summoning.cap,
      }) ??
      (ownerOnMap
        ? null
        : `Put ${this.nameOf(request.ownerKind, request.ownerId)} on the map first.`);
    if (problem) return this.reject(client, problem);
    const label = this.device(client)?.label || 'A player';
    if (players.summoning.mode === 'approval' && !approved) {
      // Asking again for the same creature for the same character corrects the first ask (it
      // carries its own count) and does not stack; a device's asks are capped like its offers.
      const same = (r: (typeof this.approvals)[number]) =>
        r.client === client &&
        !!r.summon &&
        r.summon.optionKey === request.optionKey &&
        r.summon.ownerKind === request.ownerKind &&
        r.summon.ownerId === request.ownerId;
      const others = this.approvals.filter((r) => !same(r));
      const mine = others.filter((r) => r.client === client && r.summon);
      if (mine.length >= SUMMON_ASKS_PER_DEVICE) {
        return this.reject(client, 'The DM hasn’t answered your earlier summons yet.');
      }
      this.approvals = [
        ...others,
        {
          requestId: ulid(),
          client,
          kind: request.ownerKind,
          id: request.ownerId,
          label,
          creatureName: this.nameOf(request.ownerKind, request.ownerId),
          takeover: false,
          summon: request,
        },
      ];
      this.send(client, {
        type: 'error',
        message: `Asked the DM to summon ${option!.name}. It appears when they say yes.`,
      });
      this.emit();
      return;
    }
    this.opts.logger.info(
      `table server: ${label} summons ${request.count} ${option!.name} for ${request.ownerKind} ${request.ownerId}`,
    );
    this.opts.onSummon({ kind: 'spawn', deviceLabel: label, ...request });
  }

  /** Dismiss a summon, or keep one whose owner's concentration broke. */
  private summonAction(client: Client, action: 'dismiss' | 'keep', tokenId: string): void {
    const creature = this.snapshot?.creatures.find((c) => c.kind === 'summon' && c.id === tokenId);
    if (!creature?.summon) return this.reject(client, 'That summon is gone.');
    const owner = creature.summon.owner;
    const held = this.players?.claimOf(owner.kind, owner.id);
    if (!held || held.deviceId !== client.deviceId) {
      return this.reject(client, 'That summon isn’t yours on this device.');
    }
    this.opts.onSummon(
      action === 'dismiss'
        ? { kind: 'dismiss', tokenId, deviceLabel: this.device(client)?.label || 'A player' }
        : { kind: 'keep', tokenId },
    );
  }

  /** Switch character: release everything this device holds, with a few seconds to undo. */
  private async switchCharacter(client: Client): Promise<void> {
    const deviceId = client.deviceId;
    if (!deviceId || !this.players) return;
    const released = await this.players.releaseDevice(deviceId);
    this.endDragsOf(deviceId);
    if (!released.length) return this.sendState(client);
    this.grace.set(deviceId, {
      keys: new Set(released.map((c) => `${c.creatureKind}:${c.creatureId}`)),
      until: Date.now() + UNDO_MS,
    });
    const names = released.map((c) => this.nameOf(c.creatureKind, c.creatureId));
    this.send(client, { type: 'released', names, undoMs: UNDO_MS });
    this.opts.logger.info(`table server: ${deviceId} switched character`);
    this.scheduleBroadcast(0);
    this.emit();
  }

  /** Undo: take back what Switch character released, if nobody claimed it meanwhile. */
  private async undo(client: Client): Promise<void> {
    const deviceId = client.deviceId;
    const grace = deviceId ? this.grace.get(deviceId) : undefined;
    if (deviceId) this.grace.delete(deviceId);
    if (!grace || grace.until < Date.now() || !this.players) return;
    for (const key of grace.keys) {
      const [kind, id] = key.split(':') as [CreatureKind, string];
      if (this.players.claimOf(kind, id)) continue;
      await this.players.claim(kind, id, this.device(client), '', new Date(), { takeOver: true });
    }
    this.scheduleBroadcast(0);
    this.emit();
  }

  private reject(client: Client, message: string): void {
    this.opts.logger.info(`table server: rejected (${message})`);
    this.send(client, { type: 'error', message });
  }

  private send(client: Client, msg: ServerMessage): void {
    if (client.socket.readyState === client.socket.OPEN) client.socket.send(JSON.stringify(msg));
  }

  private claimList(): Claim[] {
    return (this.players?.claims ?? []).map((c) => ({
      creatureKind: c.creatureKind,
      creatureId: c.creatureId,
      deviceId: c.deviceId,
    }));
  }

  private hasImageFor(snapshot: TableSnapshot): boolean {
    const scene = snapshot.scene;
    return (
      !!scene &&
      !!this.mapImage &&
      this.mapImage.sceneId === scene.id &&
      this.mapImage.imageKey === scene.imageKey
    );
  }

  private sendState(client: Client): void {
    const snapshot = this.snapshot;
    if (!snapshot) return;
    const view = viewFor(snapshot, this.claimList(), client.deviceId, this.hasImageFor(snapshot), {
      reclaimMode: this.players?.reclaimMode ?? 'open',
      online: this.online(),
      movement: this.players?.movement ?? { all: false, creatures: [] },
      dragging: this.draggingNow(),
      summoning: this.players?.summoning ?? { mode: 'on', cap: 8 },
    });
    const text = JSON.stringify({ type: 'state', ...view } satisfies ServerMessage);
    if (text === client.last) return;
    client.last = text;
    if (client.socket.readyState === client.socket.OPEN) client.socket.send(text);
  }

  private scheduleBroadcast(delay = BROADCAST_DELAY_MS): void {
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      for (const c of this.clients) this.sendState(c);
    }, delay);
  }

  // ---------- HTTP ----------

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (!this.allowed(req)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' }).end('Forbidden');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const path = requestPath(req.url);
    if (path === null) {
      res.writeHead(400, { 'Content-Type': 'text/plain' }).end('Bad request');
      return;
    }
    const common = {
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Resource-Policy': 'same-origin',
    };
    try {
      const map = /^\/map\/([^/]+)\/([^/]+)\.jpg$/.exec(path);
      if (map) {
        const img = this.mapImage;
        if (!img || img.sceneId !== map[1] || img.imageKey !== map[2]) return this.notFound(res);
        res.writeHead(200, {
          ...common,
          'Content-Type': 'image/jpeg',
          'Content-Length': img.jpeg.length,
          'Cache-Control': 'private, max-age=86400, immutable',
        });
        res.end(req.method === 'HEAD' ? undefined : img.jpeg);
        return;
      }
      if (path === '/shared') return this.serveShared(req, res, common);
      const tokenArt = /^\/t\/([^/]+)\/(art|glyph)$/.exec(path);
      if (tokenArt)
        return await this.serveTokenArt(res, tokenArt[1]!, tokenArt[2] as 'art' | 'glyph', common);
      // An image scene's picture, while it is on the TV (all screen types on phones).
      const screenImage = /^\/screen\/([^/]+)\/image$/.exec(path);
      if (screenImage) {
        const screen = this.snapshot?.screen;
        const src =
          screen?.kind === 'image' && screen.id === screenImage[1] ? screen.src : undefined;
        return await this.serveMedia(res, src, common);
      }
      const portrait = /^\/c\/(pc|npc|summon)\/([^/]+)\/portrait$/.exec(path);
      if (portrait) {
        const c = this.snapshot?.creatures.find(
          (x) => x.kind === portrait[1] && x.id === portrait[2],
        );
        return await this.serveMedia(res, c?.portraitSrc, common);
      }
      return await this.serveStatic(res, path, req, common);
    } catch (err) {
      this.opts.logger.warn(`table server: ${path}: ${errorMessage(err)}`);
      if (!res.headersSent) res.writeHead(500).end();
    }
  }

  private notFound(res: ServerResponse): void {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }

  /** Token pictures, only for tokens some connected device can see. */
  private async serveTokenArt(
    res: ServerResponse,
    tokenId: string,
    which: 'art' | 'glyph',
    headers: Record<string, string>,
  ): Promise<void> {
    const snapshot = this.snapshot;
    if (!snapshot) return this.notFound(res);
    const claims = this.claimList();
    const seen = [...this.clients].some((c) =>
      visibleTokenIds(snapshot, claims, c.deviceId).has(tokenId),
    );
    const token = seen ? snapshot.scene?.tokens.find((t) => t.id === tokenId) : undefined;
    return this.serveMedia(res, which === 'art' ? token?.artSrc : token?.glyphSrc, headers);
  }

  private async serveMedia(
    res: ServerResponse,
    src: string | undefined,
    headers: Record<string, string>,
  ): Promise<void> {
    const svgHeaders = {
      'Cache-Control': 'private, max-age=86400',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    };
    const glyph = src ? resolveMediaIcon(src, this.opts.icons) : null;
    if (glyph !== null) {
      const body = Buffer.from(glyph, 'utf8');
      res.writeHead(200, {
        ...headers,
        'Content-Type': CONTENT_TYPES['.svg']!,
        'Content-Length': body.length,
        ...svgHeaders,
      });
      res.end(body);
      return;
    }
    const file = src ? resolveMediaPath(src, this.opts.session) : null;
    const ext = file ? extname(file).toLowerCase() : '';
    if (!file || !IMAGE_EXTS.has(ext)) return this.notFound(res);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile()) return this.notFound(res);
    res.writeHead(200, {
      ...headers,
      'Content-Type': CONTENT_TYPES[ext]!,
      'Content-Length': info.size,
      ...(ext === '.svg' ? svgHeaders : { 'Cache-Control': svgHeaders['Cache-Control'] }),
    });
    // A file that goes away or cannot be read mid-answer ends the answer; it is not thrown.
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
  }

  private async serveStatic(
    res: ServerResponse,
    path: string,
    req: IncomingMessage,
    headers: Record<string, string>,
  ): Promise<void> {
    const root = resolve(this.opts.webDir);
    const relative = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
    const file = resolve(root, relative);
    if (!file.startsWith(root + sep)) return this.notFound(res);
    const info = await stat(file).catch(() => null);
    const ext = extname(file).toLowerCase();
    if (!info?.isFile() || !CONTENT_TYPES[ext]) return this.notFound(res);
    const html = ext === '.html';
    const host = req.headers.host ?? '';
    res.writeHead(200, {
      ...headers,
      'Content-Type': CONTENT_TYPES[ext]!,
      'Content-Length': info.size,
      'Cache-Control': html ? 'no-store' : 'private, max-age=31536000, immutable',
      ...(html
        ? {
            'Content-Security-Policy': [
              "default-src 'self'",
              "img-src 'self' data: blob:",
              "style-src 'self' 'unsafe-inline'",
              `connect-src 'self' ws://${host}`,
              "font-src 'self'",
              "object-src 'none'",
              "base-uri 'none'",
              "frame-ancestors 'none'",
            ].join('; '),
          }
        : {}),
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    // A file that goes away or cannot be read mid-answer ends the answer; it is not thrown.
    createReadStream(file)
      .on('error', () => res.destroy())
      .pipe(res);
  }
}
