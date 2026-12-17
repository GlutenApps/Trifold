import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { ulid } from 'ulid';
import {
  hostAllowed,
  isPrivateAddress,
  portsToTry,
  tableUrl,
  viewFor,
  afterWrongPin,
  companionsOf,
  creatureKey,
  controller,
  summonProblem,
  rollForTable,
  pictureTypeOf,
  PICTURE_BYTES,
  PICTURE_TYPES,
  SHEET_SHARE_BYTES,
  TABLE_PROTOCOL,
  cleanAppVersion,
  type TableRoll,
  type AnyCreatureKind,
  type SummonRequest,
  type TableSummonEvent,
  decideClaim,
  intentProblem,
  pinLocked,
  UNDO_MS,
  type Claim,
  type PinTries,
  messagePicturePath,
} from '@trifold/rules';
import { NOTHING_SHARED, type SharedContent } from './sharedContent';
import type {
  CreatureKind,
  ReclaimMode,
  ServerMessage,
  TableIntent,
  TableIntentEvent,
  TableLeftEvent,
  TableSheetEvent,
  TableSheetShareEvent,
  TablePictureEvent,
  TableTokenEvent,
  TableReleaseTarget,
  TableSnapshot,
  TableStatus,
} from '@trifold/api';
import { MEDIA_SCHEME } from '@trifold/api';
import { MESSAGE_PICTURE_FOLDER, type PlayerDevice } from '@trifold/schema';
import type { AppConfigStore } from '../appConfig';
import type { IconResources } from '../icons';
import type { LibrarySession } from '../library/session';
import { errorMessage, type Logger } from '../log';
import { lanAddresses, listenOnFirstFreePort, type BoundListener, type LanAddress } from './listen';
import { MdnsResponder } from './mdns';
import { emptyPlayers, pinMatches, PlayersStore } from './players';
import { SheetNoticesStore } from './sheetNotices';
import {
  ClientMessageSchema,
  LARGE_MESSAGES,
  MESSAGE_BYTES,
  MESSAGES_PER_SECOND,
} from './protocol';
import { requestPath } from './requestPath';
import { DEVICE_LABEL_FALLBACK, type Client } from './client';
import { Pace } from './pace';
import { TokenDrags } from './drags';
import { serveTable, type TableHttpHost } from './http';
import { SheetDesk } from './sheets';
import { TableTalk } from './talk';
import type { TalkService } from '../messages/service';

/** The most summons one device may have waiting for the DM's answer. */
const SUMMON_ASKS_PER_DEVICE = 5;
/** How often lapsed drag locks are swept. */
const LOCK_SWEEP_MS = 500;

const INTERFACE_POLL_MS = 10_000;
const HEARTBEAT_MS = 15_000;
/**
 * A device the GM's machine cannot send to as fast as the table changes (audit msg-gm#7): past
 * BEHIND_BYTES queued for it, views wait and only the newest is sent once it drains; past
 * BEHIND_CLOSE_BYTES, or behind for BEHIND_CLOSE_MS, it is cut off, and reconnects to a fresh
 * view (and only the conversations that changed). Checked every BEHIND_CHECK_MS.
 */
export const BEHIND_BYTES = 1024 * 1024;
export const BEHIND_CLOSE_BYTES = 16 * 1024 * 1024;
const BEHIND_CLOSE_MS = 30_000;
const BEHIND_CHECK_MS = 500;
/** The most lines one page may put in the log a minute, so a flood does not fill it. */
const LOG_LINES_PER_MINUTE = 20;
const BROADCAST_DELAY_MS = 30;
/** How many table rolls the hub remembers, for rolls shared into a conversation (ADR 0103). */
const RECENT_ROLLS = 500;
/** The least time between two pictures for one PC (ADR 0101). */
const PICTURE_MS = 5_000;
/**
 * The most one message to a device may hold: under the 8 MiB a player's Trifold takes
 * (`joined/lanClient.ts`), which closes the link on anything larger (audit 2026-12-13).
 */
export const MAX_SEND_BYTES = 7.5 * 1024 * 1024;
/** The least time between two notices to a device that something was held back. */
const HELD_BACK_MS = 60_000;

/** Whether a message's text is more than a device may be sent in one go. */
export function tooLargeToSend(text: string): boolean {
  // A UTF-16 unit is at most 3 bytes in UTF-8: short text needs no count.
  return text.length * 3 > MAX_SEND_BYTES && Buffer.byteLength(text) > MAX_SEND_BYTES;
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
  /** A player took their character out of the campaign, for the console to mark (ADR 0093). */
  onLeft?(event: TableLeftEvent): void;
  /** A player's character picture, written to `tokens/`, for the PC card's portrait (ADR 0101). */
  onPicture?(event: TablePictureEvent): void;
  /** The campaigns' messages (ADR 0103); absent, the table keeps none. */
  talk?: TalkService;
  /** The least time between two pictures for one PC; `PICTURE_MS` unless a test says. */
  pictureMs?: number;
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
  /** Device and version pairs already noted in the log, so a reconnecting page is noted once. */
  private versionsSeen = new Set<string>();
  private players: PlayersStore | null = null;
  /** What players changed on their PCs, for the GM (ADR 0093). */
  private notices: SheetNoticesStore | null = null;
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
  private pinTries = new Map<string, PinTries>();
  /** Players moving their tokens (drags.ts). */
  private readonly drags: TokenDrags;
  /** Sheets and homebrew players send the DM (sheets.ts). */
  private readonly desk: SheetDesk;
  /** Messages between the GM and the players (talk.ts). */
  private readonly talk: TableTalk;
  /** What the HTTP side reads of the table (http.ts). */
  private readonly http: TableHttpHost;
  /** Switch character's undo: what each device released, until when. */
  private grace = new Map<string, { keys: Set<string>; until: number }>();
  /** Cards that left whose device is being told now (ADR 0093), so it is told once. */
  private departing = new Set<string>();

  constructor(private readonly opts: TableHubOptions) {
    this.mdns = opts.mdns;
    this.drags = new TokenDrags({
      snapshot: () => this.snapshot,
      players: () => this.players,
      send: (client, msg) => this.send(client, msg),
      clientsOf: (deviceId) => this.clientsOf(deviceId),
      labelOf: (client) => this.labelOf(client),
      onToken: (event) => this.opts.onToken(event),
      scheduleBroadcast: () => this.scheduleBroadcast(),
      logger: opts.logger,
    });
    this.desk = new SheetDesk({
      players: () => this.players,
      notices: () => this.notices,
      broadcast: () => this.scheduleBroadcast(0),
      snapshot: () => this.snapshot,
      clients: () => this.clients,
      send: (client, msg) => this.send(client, msg),
      reject: (client, message) => this.reject(client, message),
      deviceLabel: (client) => this.device(client)?.label ?? '',
      nameOf: (kind, id) => this.nameOf(kind, id),
      grant: (client, kind, id, label) => this.grant(client, kind, id, label),
      emit: () => this.emit(),
      onSheet: (event) => this.opts.onSheet?.(event),
      onSheetShare: (event) => this.opts.onSheetShare?.(event),
      onLeft: (event) => this.opts.onLeft?.(event),
      releasePc: (pcId, deviceId) => this.releasePc(pcId, deviceId),
      logger: opts.logger,
    });
    this.talk = new TableTalk({
      talk: opts.talk,
      campaignId: () => (this.state === 'on' ? this.campaignId : null),
      clients: () => this.clients,
      held: (client) => this.heldPcs(client),
      party: () =>
        (this.snapshot?.creatures ?? [])
          .filter((c) => c.kind === 'pc')
          .map((c) => ({ id: c.id, name: c.name })),
      otherPcs: () => this.snapshot?.otherPcs ?? [],
      characterOf: (pcId) =>
        this.snapshot?.creatures.find((c) => c.id === pcId && c.kind === 'pc')?.character,
      send: (client, msg) => this.send(client, msg),
      reject: (client, message, clientId) => this.reject(client, message, clientId),
      labelOf: (client) => this.labelOf(client),
      pictures: {
        keep: async (bytes, ext) => {
          const { store, campaigns } = this.opts.session;
          const campaignId = this.campaignId;
          if (!store || !campaigns || !campaignId) throw new Error('no campaign is open');
          const path = `${MESSAGE_PICTURE_FOLDER}/${ulid()}${ext}`;
          await store.writeBytes(await campaigns.campaignDir(campaignId, path), bytes);
          return path;
        },
        forget: async (path) => {
          const { store, campaigns } = this.opts.session;
          if (!store || !campaigns || !this.campaignId) return;
          await store.removeFile(await campaigns.campaignDir(this.campaignId, path));
        },
      },
      tableRoll: (client, id) => {
        const made = this.recentRolls.get(id);
        return made && made.deviceId === client.deviceId ? made.roll : undefined;
      },
      logger: opts.logger,
    });
    this.http = {
      allowed: (req) => this.allowed(req),
      snapshot: () => this.snapshot,
      mapImage: () => this.mapImage,
      shared: () => this.shared,
      knownToken: (token) => !!this.players?.deviceForToken(token),
      claims: () => this.claimList(),
      viewers: () => [...this.clients].map((c) => c.deviceId),
      messagePicture: (conversationId, messageId, index) =>
        this.messagePicture(conversationId, messageId, index),
      icons: opts.icons,
      session: opts.session,
      webDir: opts.webDir,
      logger: opts.logger,
    };
  }

  status(): TableStatus {
    const port = this.port;
    const on = this.state === 'on' && port !== null;
    const names = new Map(
      (this.snapshot?.creatures ?? []).map((c) => [`${c.kind}:${c.id}`, c.name] as const),
    );
    const online = this.online();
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
      reclaimMode: this.players?.reclaimMode ?? emptyPlayers().reclaimMode,
      movement: this.players?.movement ?? emptyPlayers().movement,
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
      summoning: this.players?.summoning ?? emptyPlayers().summoning,
      rollsShared: this.players?.rollsShared ?? emptyPlayers().rollsShared,
      ...this.desk.status(),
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
      this.notices = await SheetNoticesStore.open(
        store,
        await campaigns.campaignDir(campaignId, 'sheet-notices.json'),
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
      this.timers.push(setInterval(() => this.catchUp(), BEHIND_CHECK_MS));
      this.timers.push(setInterval(() => this.drags.sweep(), LOCK_SWEEP_MS));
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
    for (const t of this.pictureLater.values()) clearTimeout(t);
    this.pictureLater.clear();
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
    this.notices = null;
    this.approvals = [];
    this.desk.clear();
    this.talk.clear();
    // A roll or a picture time belongs to the table that was on; the next one starts afresh.
    this.recentRolls.clear();
    this.pictureAt.clear();
    this.rollPace.clear();
    this.renamePace.clear();
    this.pinTries.clear();
    this.grace.clear();
    this.drags.clear();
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
      if (holder) this.drags.endOf(holder);
      if (target === 'all') this.drags.endAll();
      const what = target === 'all' ? 'every claim' : `${target.kind} ${target.id}`;
      this.opts.logger.info(`table server: GM released ${what}`);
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
        this.send(request.client, { type: 'error', message: 'The GM said no to that summon.' });
      }
    } else if (request && request.client.socket.readyState === request.client.socket.OPEN) {
      if (accept) {
        await this.grant(request.client, request.kind, request.id, request.label);
      } else {
        this.send(request.client, {
          type: 'error',
          message: `The GM kept ${request.creatureName} where it is.`,
        });
        this.opts.logger.info(`table server: GM denied ${request.kind} ${request.id}`);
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
    this.desk.cardsPushed(snapshot);
    this.snapshot = snapshot;
    this.scheduleBroadcast();
    void this.refreshShared();
    void this.depart();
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
      const server = createServer((req, res) => void serveTable(this.http, req, res));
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
    socket.on('close', (code: number) => {
      if (client.deviceId) this.note(client, `disconnected (${code})`);
      this.clients.delete(client);
      this.approvals = this.approvals.filter((a) => a.client !== client);
      // A new PC asked for by this browser has nobody to go to now (ADR 0072).
      this.desk.forget(client);
      if (client.deviceId) this.players?.touch(client.deviceId);
      // A drag dies with its page (when no other page of that device is open).
      if (client.deviceId && !this.clientsOf(client.deviceId).length) {
        this.drags.endOf(client.deviceId);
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
        // A player's characters are added and paired by the table itself (ADR 0093).
        addsCharacters: true,
        // And a character's picture becomes its PC's portrait (ADR 0101).
        takesPictures: true,
        // And keeps messages between the GM and the players (ADR 0103).
        // And answers each send that names itself (`confirmsAll`: groups, members and items too).
        ...(this.opts.talk ? { messages: true, confirmsSends: true, confirmsAll: true } : {}),
        // And names an edit's `clientId` in its refusal (audit player-ui-web#8).
        confirmsEdits: true,
      });
    }
    this.emit();
  }

  private heartbeat(): void {
    for (const c of this.clients) {
      if (!c.alive) {
        this.note(c, 'stopped answering and was dropped');
        c.socket.terminate();
        continue;
      }
      c.alive = false;
      c.socket.ping();
      if (c.ticks) this.send(c, { type: 'tick' });
    }
  }

  /** Sends a device that has drained the view it missed; cuts off one that does not drain. */
  private catchUp(): void {
    const now = Date.now();
    for (const c of this.clients) {
      if (c.socket.bufferedAmount > BEHIND_BYTES) {
        c.behindSince ??= now;
        if (now - c.behindSince >= BEHIND_CLOSE_MS) this.cutOff(c);
        continue;
      }
      c.behindSince = undefined;
      if (c.stateBehind) {
        c.stateBehind = false;
        this.sendState(c);
      }
    }
  }

  /** A device too far behind to catch up: dropped, so it reconnects to what is true now. */
  private cutOff(client: Client): void {
    const mib = (client.socket.bufferedAmount / 1024 / 1024).toFixed(1);
    this.opts.logger.warn(
      `table server: ${this.labelOf(client)} fell ${mib} MiB behind and was cut off to reconnect`,
    );
    client.socket.terminate();
  }

  private async receive(client: Client, text: string): Promise<void> {
    const now = Date.now();
    if (now - client.window.start >= 1000) client.window = { start: now, count: 0 };
    client.window.count += 1;
    if (client.window.count > MESSAGES_PER_SECOND) {
      if (client.window.count === MESSAGES_PER_SECOND + 1) {
        this.note(
          client,
          `sent more than ${MESSAGES_PER_SECOND} messages in a second; the rest are dropped`,
        );
      }
      // A sent message waits for its answer (audit msg-gm#8): it is told, not left waiting.
      // Only the first few past the limit are answered, so a flood is not met with another.
      const clientId = client.window.count <= MESSAGES_PER_SECOND * 2 ? sendIdIn(text) : undefined;
      if (clientId)
        this.reject(client, 'That is a lot at once. Wait a moment and send again.', clientId);
      return;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return this.reject(client, 'bad message');
    }
    // What a refused message is answered with names a send's own id, so its page can say so.
    const named = sendIdOf(raw);
    // Only the messages in LARGE_MESSAGES (a shared sheet, homebrew, a picture, a sent
    // message) may be larger than MESSAGE_BYTES.
    if (
      Buffer.byteLength(text) > MESSAGE_BYTES &&
      !LARGE_MESSAGES.has((raw as { type?: unknown } | null)?.type)
    ) {
      return this.reject(client, 'bad message', named);
    }
    const parsed = ClientMessageSchema.safeParse(raw);
    if (!parsed.success) {
      // What was wrong with it, for a problem report (audit msg-gm#16).
      const issue = parsed.error.issues[0];
      const type = (raw as { type?: unknown } | null)?.type;
      this.note(
        client,
        `sent a ${typeof type === 'string' ? type.slice(0, 40) : 'message'} the table cannot read (${issue?.path.join('.') || 'message'}: ${issue?.message ?? 'unknown'}), ${Buffer.byteLength(text)} bytes`,
      );
      return named
        ? this.reject(client, 'This message can’t be sent to this table.', named)
        : this.reject(client, 'bad message');
    }
    const msg = parsed.data;
    const players = this.players;
    if (!players) return;
    if (msg.type === 'hello') {
      const device = msg.token ? players.deviceForToken(msg.token) : null;
      client.deviceId = device?.deviceId ?? null;
      client.app = cleanAppVersion(msg.app);
      if (msg.accepts) client.accepts = new Set(msg.accepts);
      if (msg.talkResume) client.talkResume = msg.talkResume;
      client.ticks = msg.ticks === true;
      // Another version plays (ADR 0076), and the log says so once a device, for a problem report.
      const versions = `${client.deviceId ?? 'new'}:${client.app ?? 'older'}`;
      if (client.app !== this.opts.appVersion && !this.versionsSeen.has(versions)) {
        this.versionsSeen.add(versions);
        this.opts.logger.info(
          `table server: a page from ${client.app ? `Trifold ${client.app}` : 'an older Trifold or phone page'} joined (this is ${this.opts.appVersion ?? 'a development build'})`,
        );
      }
      if (device) players.touch(device.deviceId);
      client.last = '';
      this.sendState(client);
      // A known device learns what is shared now; one that holds something else fetches it.
      if (device) this.send(client, { type: 'shared', hash: this.shared.hash });
      // A card that left while this device was away (ADR 0093): it is told now.
      if (device) void this.depart();
      this.emit();
      return;
    }
    switch (msg.type) {
      case 'claim':
        return this.claim(client, msg.creatureKind, msg.creatureId, msg.label ?? '', msg.pin);
      case 'intent':
        return this.intent(client, msg.creatureKind, msg.creatureId, msg.intent, msg.clientId);
      case 'switch':
        return this.switchCharacter(client);
      case 'undo':
        return this.undo(client);
      case 'cancel':
        // The claim being waited for; a summon this device asked for stays with the DM.
        this.approvals = this.approvals.filter((r) => r.client !== client || !!r.summon);
        this.desk.forget(client);
        this.emit();
        return;
      case 'grab':
        return this.drags.grab(client, msg.tokenId);
      case 'preview':
        return this.drags.preview(client, msg.tokenId, msg.x, msg.y, msg.from);
      case 'hold':
        return this.drags.hold(client, msg.tokenId);
      case 'drop':
        return this.drags.drop(client, msg.tokenId, { x: msg.x, y: msg.y }, msg.from);
      case 'letGo':
        return this.drags.letGo(client, msg.tokenId);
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
        return this.roll(client, msg.expression, msg.for, msg.initiative, msg.as);
      case 'sheetOffer':
        return msg.creatureId
          ? this.desk.sheetOffer(client, msg.creatureId, msg.offer, msg.base, msg.character)
          : this.desk.newPcOffer(client, msg.offer, msg.label ?? '', msg.character);
      case 'sheetShare':
        return this.desk.sheetShare(client, msg.creatureId, msg.character);
      case 'leave':
        return this.desk.leave(client, msg.creatureId, msg.character);
      case 'homebrewOffer':
        return this.desk.homebrewOffer(client, msg.record);
      case 'picture':
        return this.picture(
          client,
          msg.creatureId,
          msg.picture.type,
          msg.picture.data,
          msg.clientId,
        );
      case 'messageSend':
      case 'messageRead':
      case 'conversationStart':
      case 'conversationAdd':
      case 'messageHistory':
      case 'messageItem':
        return this.talk.receive(client, msg);
    }
  }

  // ---------- a player's character picture (ADR 0101) ----------

  /** When each PC last got a picture, for `PICTURE_MS`. */
  private pictureAt = new Map<string, number>();
  /** A PC's picture that came sooner than `PICTURE_MS` after the last, kept when the time is up. */
  private pictureLater = new Map<string, ReturnType<typeof setTimeout>>();

  /**
   * The picture of the player's character, for the PC their device holds: kept in the
   * campaign's `tokens/` folder and handed to the console as the PC card's portrait, which
   * is also the PC's token art. Its first bytes must say it is the picture it claims to be; it is
   * never decoded here. One every `PICTURE_MS` for a PC, at most: a newer one sent sooner
   * waits for its turn and replaces any other still waiting, so the last picture always lands.
   * The picture it replaces stays until the campaign's unused pictures are removed (ADR 0100).
   */
  private picture(
    client: Client,
    pcId: string,
    type: keyof typeof PICTURE_TYPES,
    data: string,
    clientId?: string,
  ): void {
    if (!this.snapshot?.creatures.some((c) => c.kind === 'pc' && c.id === pcId)) return;
    if (!this.holds(client, pcId)) {
      return this.reject(client, 'That character isn’t yours on this device.', clientId);
    }
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > PICTURE_BYTES || pictureTypeOf(bytes) !== type) {
      return this.reject(client, 'That picture can’t be used.', clientId);
    }
    clearTimeout(this.pictureLater.get(pcId));
    this.pictureLater.delete(pcId);
    const wait =
      (this.pictureAt.get(pcId) ?? -Infinity) + (this.opts.pictureMs ?? PICTURE_MS) - Date.now();
    if (wait <= 0) return void this.keepPicture(client, pcId, type, bytes, clientId);
    const timer = setTimeout(() => {
      this.pictureLater.delete(pcId);
      void this.keepPicture(client, pcId, type, bytes, clientId);
    }, wait);
    timer.unref?.();
    this.pictureLater.set(pcId, timer);
  }

  /** Whether the device on this page holds the PC now. */
  private holds(client: Client, pcId: string): boolean {
    const held = this.players?.claimOf('pc', pcId);
    return !!client.deviceId && !!held && held.deviceId === client.deviceId;
  }

  private async keepPicture(
    client: Client,
    pcId: string,
    type: keyof typeof PICTURE_TYPES,
    bytes: Buffer,
    clientId?: string,
  ): Promise<void> {
    // A picture that waited is kept only if its PC is still that device's, on this page or on
    // the one it reconnected on (ADR 0101: the last picture always lands).
    if (!this.holds(client, pcId)) return;
    this.pictureAt.set(pcId, Date.now());
    const campaignId = this.campaignId;
    const { campaigns, store } = this.opts.session;
    if (!campaignId || !campaigns || !store) return;
    const path = `tokens/${ulid()}${PICTURE_TYPES[type]}`;
    try {
      await store.writeBytes(await campaigns.campaignDir(campaignId, path), bytes);
    } catch (err) {
      this.opts.logger.warn(`table server: picture for pc ${pcId} not kept: ${errorMessage(err)}`);
      // Said to the page, which would otherwise wait and say the table did not take it.
      return this.reject(client, 'Your picture was not kept. Try again.', clientId);
    }
    const deviceLabel = this.device(client)?.label || DEVICE_LABEL_FALLBACK;
    this.desk.pictureChanged(client, pcId);
    this.opts.onPicture?.({ deviceLabel, pcId, path });
    this.opts.logger.info(`table server: new picture for pc ${pcId}, ${bytes.length} bytes`);
  }

  // ---------- what players send the DM (sheets.ts) ----------

  /** The DM answered a homebrew offer; the console saved an accepted one already. */
  async answerHomebrew(requestId: string, accept: boolean): Promise<TableStatus> {
    this.desk.answerHomebrew(requestId, accept);
    this.emit();
    return this.status();
  }

  /** The console made the card a player asked for: it goes to that device as a claim. */
  async grantNewPc(requestId: string, pcId: string, made: boolean): Promise<TableStatus> {
    await this.desk.grantNewPc(requestId, pcId, made);
    this.emit();
    return this.status();
  }

  /** The GM's pick for a value both sides changed (ADR 0093). */
  async pickSheet(noticeId: string, field: string, pick: 'sheet' | 'card'): Promise<TableStatus> {
    this.desk.pick(noticeId, field, pick);
    return this.status();
  }

  /** Got it on a player's changes (ADR 0093). */
  async readSheetNotice(noticeId: string): Promise<TableStatus> {
    this.desk.read(noticeId);
    return this.status();
  }

  private device(client: Client): PlayerDevice | null {
    return client.deviceId
      ? (this.players?.devices.find((d) => d.deviceId === client.deviceId) ?? null)
      : null;
  }

  /** The name a page's device carries, or "A player". */
  private labelOf(client: Client): string {
    return this.device(client)?.label || DEVICE_LABEL_FALLBACK;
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
        this.opts.logger.info(`table server: asked the GM for ${kind} ${id}`);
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
        this.drags.endOf(from);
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
  /** A change a player asked for; `clientId` names it in a refusal (`confirmsEdits`). */
  private intent(
    client: Client,
    kind: AnyCreatureKind,
    id: string,
    intent: TableIntent,
    clientId?: string,
  ): void {
    const reject = (message: string) => this.reject(client, message, clientId);
    const creature = this.snapshot?.creatures.find((c) => c.kind === kind && c.id === id);
    if (!creature) return reject('That character isn’t on the table right now.');
    // A summon answers to whoever holds its owner.
    const owner = controller(creature);
    const held = this.players?.claimOf(owner.kind, owner.id);
    if (!held || held.deviceId !== client.deviceId) {
      return reject('That character isn’t yours on this device.');
    }
    const problem = intentProblem(intent, creature);
    if (problem) return reject(problem);
    if (intent.kind === 'rename') {
      // The same name again changes nothing; a new one is the GM's to hear of (ADR 0102).
      const name = intent.name.trim();
      if (name === creature.name) return;
      if (!this.renamePace.allow(held.deviceId)) {
        return reject('That is a lot of renames at once. Wait a moment.');
      }
      this.desk.renamed(client, id, creature.name, name);
      intent = { kind: 'rename', name };
    }
    this.opts.onIntent({
      deviceLabel: this.labelOf(client),
      creatureKind: kind,
      creatureId: id,
      intent,
    });
  }

  // ---------- table rolls ----------

  private rollSeq = 0;
  /** Rolls a device asks for: far more than a player rolls, far fewer than fill the GM's screen. */
  private rollPace = new Pace(10, 5_000);
  /** Renames a device asks for, each a notice for the GM (ADR 0102). */
  private renamePace = new Pace(3, 10_000);
  /**
   * The latest table rolls and the device that made each, so a roll shared into a conversation
   * (ADR 0103) is shared as the table made it. Memory only, like the rolls themselves.
   */
  private recentRolls = new Map<string, { roll: TableRoll; deviceId: string }>();

  /**
   * A Table roll (ADR 0059): a player holding a character asks, the roll is made here on the
   * DM's machine, and the result goes to the DM's roll log and to every device at the table
   * that holds a creature, or only to the device that rolled while the GM keeps players' rolls
   * apart (ADR 0099). It is named for the player's character. Nothing is kept: a device that
   * connects later sees rolls from then on.
   */
  private roll(
    client: Client,
    expression: string,
    what?: string,
    initiative?: { creatureKind: AnyCreatureKind; creatureId: string },
    as?: { creatureKind: AnyCreatureKind; creatureId: string },
  ): void {
    const claims = (this.players?.claims ?? []).filter((c) => c.deviceId === client.deviceId);
    if (!client.deviceId || claims.length === 0) {
      return this.reject(client, 'Pick a character before rolling at the table.');
    }
    if (!this.rollPace.allow(client.deviceId)) {
      return this.reject(client, 'That is a lot of rolls at once. Wait a moment and roll again.');
    }
    const made = rollForTable(expression);
    if (!made.ok) return this.reject(client, made.problem);
    // The character the player rolled as, if they hold it (ADR 0091); else their own character
    // names the roll, and a companion only when that is all they hold.
    const held =
      (as &&
        claims.find((c) => c.creatureKind === as.creatureKind && c.creatureId === as.creatureId)) ||
      claims.find((c) => c.creatureKind === 'pc') ||
      claims[0]!;
    const by =
      this.snapshot?.creatures.find((c) => c.kind === held.creatureKind && c.id === held.creatureId)
        ?.name ??
      this.device(client)?.label ??
      DEVICE_LABEL_FALLBACK;
    const at = Date.now();
    const roll: TableRoll = {
      id: `table-${at}-${++this.rollSeq}`,
      at,
      by,
      byId: `${held.creatureKind}:${held.creatureId}`,
      ...made.roll,
      // A roll from a sheet says what it was (ADR 0075): "Stealth check: 1d20+7".
      ...(what ? { label: `${what}: ${made.roll.label}` } : {}),
    };
    this.recentRolls.set(roll.id, { roll, deviceId: client.deviceId });
    if (this.recentRolls.size > RECENT_ROLLS) {
      this.recentRolls.delete(this.recentRolls.keys().next().value!);
    }
    const holding = new Set((this.players?.claims ?? []).map((c) => c.deviceId));
    const shared = this.players?.rollsShared ?? true;
    for (const c of this.clients) {
      if (!c.deviceId || !holding.has(c.deviceId)) continue;
      const mine = c.deviceId === client.deviceId;
      // Kept apart, the roll goes to the device that made it and nowhere else at the table.
      if (mine || shared) this.send(c, { type: 'rolled', roll, mine });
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
  private clientsOf(deviceId: string): Client[] {
    return [...this.clients].filter((c) => c.deviceId === deviceId);
  }

  /** The DM grabbed a token: a player's drag on it ends at once (DM priority). */
  dmGrab(tokenId: string): void {
    this.drags.dmGrab(tokenId);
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
      // Drags already going on stop with the lock.
      if (locked) this.drags.endLocked();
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

  /** A PC let go by the table itself (ADR 0093), with its companions and any drag. */
  private async releasePc(pcId: string, deviceId: string): Promise<void> {
    const players = this.players;
    if (!players) return;
    await players.release({ kind: 'pc', id: pcId });
    await this.releaseCompanions(pcId, deviceId);
    this.drags.endOf(deviceId);
    this.scheduleBroadcast(0);
    this.emit();
  }

  /**
   * Cards that left the campaign (ADR 0093): a connected device holding one lets it go and is
   * told `removed`. A device away keeps its claim until it connects, so it is told then.
   */
  private async depart(): Promise<void> {
    const players = this.players;
    for (const pc of this.snapshot?.left ?? []) {
      const held = players?.claimOf('pc', pc.id);
      if (!held || this.departing.has(pc.id)) continue;
      const clients = this.clientsOf(held.deviceId);
      if (!clients.length) continue;
      this.departing.add(pc.id);
      try {
        await this.releasePc(pc.id, held.deviceId);
        for (const client of clients) {
          this.send(client, {
            type: 'removed',
            creatureId: pc.id,
            name: pc.name,
            ...(pc.character ? { character: pc.character } : {}),
          });
        }
        this.opts.logger.info(`table server: pc ${pc.id} left the campaign; its device was told`);
      } finally {
        this.departing.delete(pc.id);
      }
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
  private async releaseOne(client: Client, kind: CreatureKind, id: string): Promise<void> {
    const held = this.players?.claimOf(kind, id);
    if (!held || held.deviceId !== client.deviceId) return;
    await this.players!.release({ kind, id });
    this.drags.endOf(client.deviceId!);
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
        this.send(c, { type: 'error', message: `The GM gave ${name} to another device.` });
      }
    }
    this.opts.logger.info(`table server: GM gave ${target.kind} ${target.id} to ${deviceId}`);
    this.scheduleBroadcast(0);
    this.emit();
    return this.status();
  }

  /** Players see each other's rolls (ADR 0099), saved in the campaign's players.json. */
  async setRollsShared(shared: boolean): Promise<TableStatus> {
    if (this.players) {
      await this.players.setRollsShared(shared);
      this.opts.logger.info(
        `table server: players see each other's rolls ${shared ? 'on' : 'off'}`,
      );
      this.scheduleBroadcast(0);
    }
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
    const label = this.labelOf(client);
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
        return this.reject(client, 'The GM hasn’t answered your earlier summons yet.');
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
        message: `Asked the GM to summon ${option!.name}. It appears when they say yes.`,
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
        ? { kind: 'dismiss', tokenId, deviceLabel: this.labelOf(client) }
        : { kind: 'keep', tokenId },
    );
  }

  /** Switch character: release everything this device holds, with a few seconds to undo. */
  private async switchCharacter(client: Client): Promise<void> {
    const deviceId = client.deviceId;
    if (!deviceId || !this.players) return;
    const released = await this.players.releaseDevice(deviceId);
    this.drags.endOf(deviceId);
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

  private reject(client: Client, message: string, clientId?: string): void {
    this.note(client, `was refused (${message})`);
    this.send(client, { type: 'error', message, ...(clientId ? { clientId } : {}) });
  }

  /**
   * One line in the log about a page, naming it and its Trifold version (audit msg-gm#16), at most
   * LOG_LINES_PER_MINUTE a minute for each.
   */
  private note(client: Client, what: string): void {
    const now = Date.now();
    if (!client.logged || now - client.logged.start >= 60_000)
      client.logged = { start: now, count: 0 };
    client.logged.count += 1;
    if (client.logged.count > LOG_LINES_PER_MINUTE) return;
    const version = client.app ? `Trifold ${client.app}` : 'an older page';
    this.opts.logger.info(`table server: ${this.labelOf(client)} (${version}) ${what}`);
  }

  private send(client: Client, msg: ServerMessage): void {
    this.deliver(client, JSON.stringify(msg), msg.type);
  }

  /**
   * One message on its way to a device. One too large for a player's Trifold to take is not
   * sent: the device would drop the link and hear the same again when it came back. The GM's
   * log says what it was, and the device is told something was held back, at most once a minute.
   */
  private deliver(client: Client, text: string, type: string): void {
    if (client.socket.readyState !== client.socket.OPEN) return;
    if (client.socket.bufferedAmount > BEHIND_CLOSE_BYTES) return this.cutOff(client);
    if (!tooLargeToSend(text)) {
      client.socket.send(text);
      return;
    }
    const now = Date.now();
    if (client.heldBackAt !== undefined && now - client.heldBackAt < HELD_BACK_MS) return;
    client.heldBackAt = now;
    const mib = (Buffer.byteLength(text) / 1024 / 1024).toFixed(1);
    this.opts.logger.warn(
      `table server: a ${type} message of ${mib} MiB for ${this.labelOf(client)} was too large to send`,
    );
    const message =
      'Your GM’s table had something too large to send you. Ask your GM to remove the large handout or record.';
    client.socket.send(JSON.stringify({ type: 'error', message } satisfies ServerMessage));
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

  /** The snapshot with each PC's values waiting for the GM's pick (ADR 0093). */
  private withPending(snapshot: TableSnapshot): TableSnapshot {
    if (!this.notices?.notices.length) return snapshot;
    return {
      ...snapshot,
      creatures: snapshot.creatures.map((c) => {
        if (c.kind !== 'pc') return c;
        const pending = this.desk.pending(c.id);
        return pending.length ? { ...c, pending } : c;
      }),
    };
  }

  /**
   * A picture in a message (ADR 0103), as a media address to serve, while a page holding one of
   * the conversation's PCs is connected; otherwise none, so nobody else is ever served it.
   */
  private async messagePicture(
    conversationId: string,
    messageId: string,
    index = 0,
  ): Promise<string | undefined> {
    const talk = this.opts.talk;
    const campaignId = this.state === 'on' ? this.campaignId : null;
    const campaigns = this.opts.session.campaigns;
    if (!talk || !campaignId || !campaigns) return undefined;
    const c = (await talk.of(campaignId)).get(conversationId);
    const message = c?.messages.find((m) => m.id === messageId);
    const path = message && messagePicturePath(message, index);
    if (!c || !path) return undefined;
    const member = [...this.clients].some((client) =>
      this.heldPcs(client).some((pc) => c.members.includes(pc)),
    );
    if (!member) return undefined;
    const file = await campaigns.campaignDir(campaignId, path);
    return `${MEDIA_SCHEME}://library/${file.split('/').map(encodeURIComponent).join('/')}`;
  }

  /** The PCs the client's device holds. */
  private heldPcs(client: Client): string[] {
    if (!client.deviceId) return [];
    return (this.players?.claims ?? [])
      .filter((c) => c.deviceId === client.deviceId && c.creatureKind === 'pc')
      .map((c) => c.creatureId);
  }

  private sendState(client: Client): void {
    const snapshot = this.snapshot;
    if (!snapshot) return;
    // A device still taking what was sent before gets the newest view once it has (audit msg-gm#7).
    if (client.socket.bufferedAmount > BEHIND_BYTES) {
      client.stateBehind = true;
      return;
    }
    // Its conversations follow what the device holds (ADR 0103).
    this.talk.sync(client);
    const view = viewFor(
      this.withPending(snapshot),
      this.claimList(),
      client.deviceId,
      this.hasImageFor(snapshot),
      {
        reclaimMode: this.players?.reclaimMode ?? emptyPlayers().reclaimMode,
        online: this.online(),
        movement: this.players?.movement ?? emptyPlayers().movement,
        dragging: this.drags.active(),
        summoning: this.players?.summoning ?? emptyPlayers().summoning,
        rollsShared: this.players?.rollsShared ?? true,
      },
    );
    const text = JSON.stringify({ type: 'state', ...view } satisfies ServerMessage);
    if (text === client.last) return;
    client.last = text;
    this.deliver(client, text, 'state');
  }

  private scheduleBroadcast(delay = BROADCAST_DELAY_MS): void {
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      for (const c of this.clients) this.sendState(c);
    }, delay);
  }
}

/** A sent message's `clientId`, read before the message is checked: one a page could give. */
function sendIdOf(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const m = raw as { type?: unknown; clientId?: unknown };
  return m.type === 'messageSend' &&
    typeof m.clientId === 'string' &&
    /^[\w-]{1,64}$/.test(m.clientId)
    ? m.clientId
    : undefined;
}

/** The same, from a message's text without reading it all: for one past the rate, kept cheap. */
function sendIdIn(text: string): string | undefined {
  if (!text.includes('"messageSend"')) return undefined;
  return /"clientId":"([\w-]{1,64})"/.exec(text)?.[1];
}
